// Request guard for the public and money-moving functions: per-device and per-address limits, a short-lived
// reputation per address, and a Cloudflare Turnstile check that is asked for only when it is needed.
import { HttpError, type Rpc } from "./ops.ts";

export interface GuardRule {
  bucket: string;
  /** Requests one device may make in a window. Requests with no device id are held to twice this per address. */
  limit: number;
  windowSeconds: number;
  /** Requests one network address may make in a window. Generous, because many phones share one carrier address. */
  ipLimit?: number;
  /** "risky" asks for the bot check only from addresses with a bad recent record. "always" asks every time. */
  captcha?: "risky" | "always";
  /** Also count per signed-in person. */
  perUser?: boolean;
}

/** Which functions are guarded and how hard. Provider callbacks are left out on purpose: they are verified by signature or secret. */
export const ROUTE_RULES: Record<string, GuardRule> = {
  "visit-request":     { bucket: "visit-request", limit: 6, windowSeconds: 600, ipLimit: 80, captcha: "risky" },
  "visit-code-send":   { bucket: "visit-code", limit: 3, windowSeconds: 600, ipLimit: 40, captcha: "always" },
  "invite-lookup":     { bucket: "invite-lookup", limit: 30, windowSeconds: 60, ipLimit: 300 },
  "invite-accept":     { bucket: "invite-accept", limit: 6, windowSeconds: 600, ipLimit: 60, captcha: "always" },
  "phone-code-send":   { bucket: "phone-code", limit: 3, windowSeconds: 600, ipLimit: 60, perUser: true },
  "phone-code-verify": { bucket: "phone-verify", limit: 10, windowSeconds: 600, ipLimit: 120, perUser: true },
  "email-verified-sync": { bucket: "email-sync", limit: 20, windowSeconds: 60, ipLimit: 300 },
  "paystack-init":     { bucket: "pay-init", limit: 10, windowSeconds: 60, ipLimit: 200, perUser: true },
  "paystack-verify":   { bucket: "pay-verify", limit: 40, windowSeconds: 60, ipLimit: 400, perUser: true },
  "daraja-stk":        { bucket: "stk", limit: 6, windowSeconds: 60, ipLimit: 200, perUser: true },
  "platform-pay":      { bucket: "platform-pay", limit: 6, windowSeconds: 60, ipLimit: 200, perUser: true },
  "paystack-banks":    { bucket: "banks", limit: 20, windowSeconds: 60, ipLimit: 200, perUser: true },
  "account-delete":    { bucket: "account-delete", limit: 5, windowSeconds: 600, ipLimit: 40, perUser: true },
};

export class RateLimited extends HttpError {
  constructor(public retryAfter: number) {
    super(429, retryAfter > 90 ? `Too many attempts. Please try again in ${Math.ceil(retryAfter / 60)} minutes.` : `Too many attempts. Please wait ${retryAfter} seconds and try again.`);
  }
}

export type CaptchaResult = "ok" | "bad" | "unavailable";
export interface GuardDeps {
  rpc: Rpc;
  ipHash: string;
  deviceHash?: string | null;
  userId?: string | null;
  captchaToken?: string | null;
  /** Left out when no Turnstile secret is set, which turns the bot check off. */
  verifyCaptcha?: (token: string) => Promise<CaptchaResult>;
}

type Verdict = { decision: "allow" | "challenge" | "block"; retry_after?: number };

export async function enforce(rule: GuardRule, d: GuardDeps): Promise<void> {
  const checks: Array<[string, number]> = d.deviceHash
    ? [[`dev:${d.deviceHash}`, rule.limit], [`ip:${d.ipHash}`, rule.ipLimit ?? rule.limit * 10]]
    : [[`ip:${d.ipHash}`, rule.limit * 2]];
  if (rule.perUser && d.userId) checks.push([`user:${d.userId}`, rule.limit]);

  let wait = 0, challenge = false;
  for (const [key, limit] of checks) {
    const { data, error } = await d.rpc("guard_hit", { p_bucket: rule.bucket, p_key: key, p_ip_hash: d.ipHash, p_limit: limit, p_window_seconds: rule.windowSeconds });
    if (error) { console.error("guard unavailable:", error.message); return; }   // never lock people out because the guard itself is down
    const verdict = data as Verdict;
    if (verdict.decision === "block") wait = Math.max(wait, verdict.retry_after ?? rule.windowSeconds);
    else if (verdict.decision === "challenge") challenge = true;
  }
  if (wait > 0) throw new RateLimited(wait);

  if (!d.verifyCaptcha || !(challenge || rule.captcha === "always")) return;
  if (!d.captchaToken) throw new HttpError(428, "Please complete the quick check and try again.");
  if ((await d.verifyCaptcha(d.captchaToken)) === "bad") {
    await d.rpc("guard_strike", { p_ip_hash: d.ipHash, p_points: 3 });
    throw new HttpError(428, "The check did not pass. Please try again.");
  }
}

/** Cloudflare Turnstile. If Cloudflare cannot be reached the request goes through rather than blocking real people. */
export function turnstileVerifier(secret: string, ip: string, fetcher: typeof fetch = fetch) {
  return async (token: string): Promise<CaptchaResult> => {
    try {
      const response = await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST", body: new URLSearchParams({ secret, response: token, remoteip: ip }), signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) return "unavailable";
      const result = (await response.json()) as { success?: boolean };
      return result.success ? "ok" : "bad";
    } catch (error) {
      console.error("turnstile unreachable:", error instanceof Error ? error.message : error);
      return "unavailable";
    }
  };
}

export const routeName = (url: string): string => new URL(url).pathname.split("/").filter(Boolean).pop() ?? "";

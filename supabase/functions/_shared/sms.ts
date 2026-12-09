// One-time codes for new landlords, sent as a WhatsApp message through Reawap (https://reawap.com/docs).
// This is the only message the platform sends outside the app: reminders and account events are in-app notifications.
// The file keeps its old name so imports stay stable; nothing here sends an SMS any more.

export interface SmsProvider { send(to: string, text: string): Promise<{ id: string }> }

/** 0712345678, +254712345678 and 254712345678 all become 254712345678 (international format, which Reawap accepts). Anything else is refused. */
export function toInternational(local: string): string {
  const digits = local.replace(/[\s-]/g, "").replace(/^\+/, "");
  if (/^(07|01)\d{8}$/.test(digits)) return "254" + digits.slice(1);
  if (/^254[71]\d{8}$/.test(digits)) return digits;
  throw new Error("Invalid phone number");
}

/** Prints the code instead of sending it. Only used when OTP_PROVIDER is set to console on purpose (local development). */
export function consoleProvider(): SmsProvider {
  return { async send(to, text) { console.log(`[otp:console] to=${to} text=${text}`); return { id: "console" }; } };
}

export const REAWAP_DEFAULT_URL = "https://reawap.com/api/v1/messages";

/**
 * Reawap: POST /v1/messages with a Bearer key, { to, text } and an Idempotency-Key. It answers 202 with the message in status "queued".
 * The only setting needed is REAWAP_API_KEY, a key created for the linked WhatsApp number (it starts with rw_live_). REAWAP_API_URL is optional.
 */
export function reawapProvider(get: (k: string) => string | undefined, fetcher: typeof fetch = fetch): SmsProvider {
  return {
    async send(to, text) {
      const key = get("REAWAP_API_KEY")?.trim();
      if (!key) throw new Error("Missing setting REAWAP_API_KEY");
      const res = await fetcher(get("REAWAP_API_URL")?.trim() || REAWAP_DEFAULT_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `otp-${crypto.randomUUID()}` },
        body: JSON.stringify({ to, text }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await res.json().catch(() => null) as { id?: unknown; code?: unknown } | null;
      if (!res.ok) {
        const code = String(body?.code ?? "");
        const detail = code === "not_on_whatsapp" ? "That number is not on WhatsApp."
          : code === "invalid_phone" ? "That phone number is not valid."
            : code === "number_offline" ? "The WhatsApp sender is offline. Please try again shortly."
              : code === "rate_limited" ? "Too many codes were requested. Please try again in a minute."
                : code === "invalid_api_key" || code === "missing_api_key" ? "The Reawap key is invalid."
                  : `Reawap rejected the message (HTTP ${res.status}${code ? `, ${code}` : ""}).`;
        throw new Error(detail);
      }
      if (typeof body?.id !== "string" || body.id === "") throw new Error("Reawap returned no message ID.");
      return { id: body.id };
    },
  };
}

/** Raised when the code sender has not been set up yet. The web plumbing turns it into a 503 with this message. */
export class SmsSetupError extends Error { override name = "SmsSetupError"; }

/** Throws a plain-language error when codes cannot be sent yet. Call it before issuing a code. */
export function assertSmsConfigured(get: (k: string) => string | undefined): void {
  const which = get("OTP_PROVIDER")?.trim() || "reawap";
  if (which === "console") return;
  if (which !== "reawap") throw new SmsSetupError("Verification codes are not set up yet: OTP_PROVIDER must be reawap.");
  if (!get("REAWAP_API_KEY")?.trim()) throw new SmsSetupError("Verification codes are not set up yet. The administrator must add the REAWAP_API_KEY in the project settings.");
}

/** Built without checking the settings, so jobs that never send a code keep working before Reawap is set up. The check runs at send time. */
export function providerFromEnv(get: (k: string) => string | undefined): SmsProvider {
  const which = get("OTP_PROVIDER")?.trim() || "reawap";
  if (which === "console") return consoleProvider();
  return { async send(to, text) { assertSmsConfigured(get); return reawapProvider(get).send(to, text); } };
}

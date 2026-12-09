import nodeAssert from "node:assert/strict";
import { enforce, RateLimited, ROUTE_RULES, routeName, turnstileVerifier, type GuardDeps } from "../_shared/guard.ts";

const eq = (a: unknown, b: unknown) => nodeAssert.deepStrictEqual(a, b);

function stub(verdict: (key: string) => unknown) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const rpc: GuardDeps["rpc"] = (fn, args) => { calls.push({ fn, args }); return Promise.resolve({ data: verdict(String(args.p_key ?? "")), error: null }); };
  return { calls, rpc };
}
const allow = { decision: "allow" };
const rule = ROUTE_RULES["visit-request"]!;

Deno.test("guard: a device is held to the tight limit and its address to the generous one", async () => {
  const s = stub(() => allow);
  await enforce(rule, { rpc: s.rpc, ipHash: "ip", deviceHash: "dev" });
  eq(s.calls.map((c) => [c.args.p_key, c.args.p_limit]), [["dev:dev", rule.limit], ["ip:ip", rule.ipLimit]]);
});

Deno.test("guard: a caller with no device id is held to a stricter address limit", async () => {
  const s = stub(() => allow);
  await enforce(rule, { rpc: s.rpc, ipHash: "ip" });
  eq(s.calls.map((c) => [c.args.p_key, c.args.p_limit]), [["ip:ip", rule.limit * 2]]);
});

Deno.test("guard: a block becomes a 429 that says how long to wait", async () => {
  const s = stub((key) => key.startsWith("dev:") ? { decision: "block", retry_after: 42 } : allow);
  const error = await enforce(rule, { rpc: s.rpc, ipHash: "ip", deviceHash: "dev" }).then(() => null, (e) => e);
  nodeAssert.ok(error instanceof RateLimited);
  eq([error.status, error.retryAfter], [429, 42]);
  nodeAssert.match(error.message, /42 seconds/);
});

Deno.test("guard: a risky address is asked for the bot check, and a failed check counts against it", async () => {
  const s = stub(() => ({ decision: "challenge" }));
  const noToken = await enforce(rule, { rpc: s.rpc, ipHash: "ip", verifyCaptcha: () => Promise.resolve("ok") }).then(() => null, (e) => e);
  eq(noToken.status, 428);
  await enforce(rule, { rpc: s.rpc, ipHash: "ip", captchaToken: "t", verifyCaptcha: () => Promise.resolve("ok") });
  const bad = await enforce(rule, { rpc: s.rpc, ipHash: "ip", captchaToken: "t", verifyCaptcha: () => Promise.resolve("bad") }).then(() => null, (e) => e);
  eq(bad.status, 428);
  nodeAssert.ok(s.calls.some((c) => c.fn === "guard_strike"));
});

Deno.test("guard: it never locks people out when it cannot do its job", async () => {
  const down: GuardDeps["rpc"] = () => Promise.resolve({ data: null, error: { message: "db down" } });
  await enforce(rule, { rpc: down, ipHash: "ip" });
  const s = stub(() => ({ decision: "challenge" }));
  await enforce(rule, { rpc: s.rpc, ipHash: "ip", captchaToken: "t", verifyCaptcha: () => Promise.resolve("unavailable") });
});

Deno.test("guard: sms-sending routes always ask for the bot check once it is configured", async () => {
  eq(ROUTE_RULES["visit-code-send"]!.captcha, "always");
  const s = stub(() => allow);
  const error = await enforce(ROUTE_RULES["visit-code-send"]!, { rpc: s.rpc, ipHash: "ip", verifyCaptcha: () => Promise.resolve("ok") }).then(() => null, (e) => e);
  eq(error.status, 428);
});

Deno.test("guard: turnstile answers map to ok, bad and unavailable", async () => {
  const reply = (body: unknown, status = 200) => (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;
  eq(await turnstileVerifier("s", "1.1.1.1", reply({ success: true }))("t"), "ok");
  eq(await turnstileVerifier("s", "1.1.1.1", reply({ success: false }))("t"), "bad");
  eq(await turnstileVerifier("s", "1.1.1.1", reply({}, 500))("t"), "unavailable");
  eq(await turnstileVerifier("s", "1.1.1.1", (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch)("t"), "unavailable");
});

Deno.test("guard: the function name comes from the last part of the address", () => {
  eq(routeName("https://x.supabase.co/functions/v1/visit-request"), "visit-request");
  eq(routeName("https://x.supabase.co/functions/v1/visit-request?x=1"), "visit-request");
});

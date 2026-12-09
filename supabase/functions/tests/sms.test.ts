import { assertEquals, assertRejects } from "jsr:@std/assert";
import { reawapProvider } from "../_shared/sms.ts";

const config = (k: string) => (k === "REAWAP_API_KEY" ? "rw_live_key" : undefined);

Deno.test("reawap: posts the documented fields with a bearer key and reads the message id", async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const ok = reawapProvider(config, (async (u: string | URL | Request, init?: RequestInit) => {
    seen = { url: String(u), init: init! };
    return new Response(JSON.stringify({ id: "cmx1", status: "queued" }), { status: 202 });
  }) as typeof fetch);
  assertEquals(await ok.send("254712345678", "hello"), { id: "cmx1" });
  assertEquals(seen!.url, "https://reawap.com/api/v1/messages");
  assertEquals((seen!.init.headers as Record<string, string>).Authorization, "Bearer rw_live_key");
  assertEquals(JSON.parse(seen!.init.body as string), { to: "254712345678", text: "hello" });
});

Deno.test("reawap: every failure says what to do, and a missing key is named", async () => {
  const respond = (status: number, body: unknown) => reawapProvider(config, async () => new Response(JSON.stringify(body), { status }));
  await assertRejects(() => respond(422, { code: "not_on_whatsapp" }).send("254712345678", "x"), Error, "not on WhatsApp");
  await assertRejects(() => respond(503, { code: "number_offline" }).send("254712345678", "x"), Error, "offline");
  await assertRejects(() => respond(401, { code: "invalid_api_key" }).send("254712345678", "x"), Error, "invalid");
  await assertRejects(() => respond(202, {}).send("254712345678", "x"), Error, "no message ID");
  await assertRejects(() => reawapProvider(() => undefined, async () => new Response("{}")).send("254712345678", "x"), Error, "REAWAP_API_KEY");
});

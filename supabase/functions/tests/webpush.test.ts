import nodeAssert from "node:assert/strict";
import { base64UrlEncode } from "../_shared/webpush_encoding.ts";
import { ExpiredPushSubscription, sendWebPush, type PushSubscription, type WebPushConfig } from "../_shared/webpush.ts";

const eq = (a: unknown, b: unknown) => nodeAssert.deepStrictEqual(a, b);

Deno.test("web push encrypts a payload and signs the push-service request", async () => {
  const receiver = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicJwk = await crypto.subtle.exportKey("jwk", vapid.publicKey);
  const privateJwk = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  const subscription: PushSubscription = {
    id: "s1",
    user_id: "u1",
    endpoint: "https://fcm.googleapis.com/fcm/send/test",
    p256dh: base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", receiver.publicKey))),
    auth: base64UrlEncode(crypto.getRandomValues(new Uint8Array(16))),
  };
  const config: WebPushConfig = {
    publicKey: base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", vapid.publicKey))),
    privateKey: privateJwk.d!,
    subject: "mailto:admin@example.com",
  };
  let request: { url: string; headers: Headers; body: Uint8Array } | undefined;
  await sendWebPush(subscription, { title: "Rent due today", body: "KES 6500", href: "/tenant" }, config, (async (input, init) => {
    request = { url: String(input), headers: new Headers(init?.headers), body: new Uint8Array(init?.body as ArrayBuffer) };
    return new Response(null, { status: 201 });
  }) as typeof fetch);
  eq(request?.url, subscription.endpoint);
  eq(request?.headers.get("Content-Encoding"), "aes128gcm");
  eq(request?.headers.get("Content-Type"), "application/octet-stream");
  eq(request?.headers.get("TTL"), "60");
  nodeAssert.match(request?.headers.get("Authorization") ?? "", /^vapid t=[^.]+\.[^.]+\.[^.]+, k=/);
  nodeAssert.ok((request?.body.length ?? 0) > 90);
  nodeAssert.equal(request?.body[20], 65);
  nodeAssert.equal(publicJwk.crv, "P-256");
});

Deno.test("web push refuses arbitrary endpoints and identifies expired subscriptions", async () => {
  const receiver = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  const subscription: PushSubscription = {
    id: "s1", user_id: "u1", endpoint: "https://fcm.googleapis.com/fcm/send/test",
    p256dh: base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", receiver.publicKey))),
    auth: base64UrlEncode(crypto.getRandomValues(new Uint8Array(16))),
  };
  const config: WebPushConfig = {
    publicKey: base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", vapid.publicKey))),
    privateKey: privateJwk.d!, subject: "mailto:admin@example.com",
  };
  const payload = { title: "Reminder", body: "Rent is due", href: "/tenant" };
  await nodeAssert.rejects(() => sendWebPush({ ...subscription, endpoint: "http://127.0.0.1/admin" }, payload, config), /Unsupported Web Push endpoint/);
  await nodeAssert.rejects(
    () => sendWebPush(subscription, payload, config, (async () => new Response(null, { status: 410 })) as typeof fetch),
    ExpiredPushSubscription,
  );
});

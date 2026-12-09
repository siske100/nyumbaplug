import { base64UrlDecode, base64UrlEncode } from "./webpush_encoding.ts";

export interface PushSubscription {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushPayload { title: string; body: string; href: string; tag?: string }
export interface WebPushConfig { publicKey: string; privateKey: string; subject: string }

export class ExpiredPushSubscription extends Error {}

function pushOrigin(endpoint: string) {
  const url = new URL(endpoint);
  const hostAllowed = url.hostname === "fcm.googleapis.com"
    || url.hostname === "updates.push.services.mozilla.com"
    || url.hostname === "web.push.apple.com"
    || url.hostname.endsWith(".notify.windows.com");
  if (url.protocol !== "https:" || !hostAllowed) throw new Error("Unsupported Web Push endpoint");
  return url.origin;
}

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

async function hmac(keyBytes: Uint8Array, value: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", new Uint8Array(keyBytes), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new Uint8Array(value)));
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number) {
  const blocks: Uint8Array[] = [];
  let previous = new Uint8Array();
  for (let counter = 1; blocks.reduce((n, block) => n + block.length, 0) < length; counter++) {
    previous = await hmac(prk, concat(previous, info, new Uint8Array([counter])));
    blocks.push(previous);
  }
  return concat(...blocks).slice(0, length);
}

async function encryptPayload(subscription: PushSubscription, payload: WebPushPayload) {
  const uaPublic = base64UrlDecode(subscription.p256dh);
  const authSecret = base64UrlDecode(subscription.auth);
  const receiver = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const sender = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey("raw", sender.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: receiver }, sender.privateKey, 256));
  const keyPrk = await hmac(authSecret, shared);
  const keyInfo = concat(new TextEncoder().encode("WebPush: info\0"), uaPublic, senderPublic);
  const ikm = await hkdfExpand(keyPrk, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = await hkdfExpand(prk, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpand(prk, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
  const plaintext = concat(new TextEncoder().encode(JSON.stringify(payload)), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));
  const header = new Uint8Array(21 + senderPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = senderPublic.length;
  header.set(senderPublic, 21);
  return concat(header, ciphertext);
}

function vapidKey(config: WebPushConfig) {
  const publicBytes = base64UrlDecode(config.publicKey);
  const privateBytes = base64UrlDecode(config.privateKey);
  if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32) throw new Error("Invalid Web Push VAPID key");
  return {
    x: base64UrlEncode(publicBytes.slice(1, 33)),
    y: base64UrlEncode(publicBytes.slice(33, 65)),
    d: base64UrlEncode(privateBytes),
  };
}

async function authorization(endpoint: string, config: WebPushConfig) {
  const key = vapidKey(config);
  const signingKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", ...key, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const encodeJson = (value: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
  const header = encodeJson({ typ: "JWT", alg: "ES256" });
  const claims = encodeJson({ aud: pushOrigin(endpoint), exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60, sub: config.subject });
  const unsigned = `${header}.${claims}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, new TextEncoder().encode(unsigned)));
  return `vapid t=${unsigned}.${base64UrlEncode(signature)}, k=${config.publicKey}`;
}

export async function sendWebPush(subscription: PushSubscription, payload: WebPushPayload, config: WebPushConfig, fetcher: typeof fetch = fetch) {
  const body = await encryptPayload(subscription, payload);
  const response = await fetcher(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: await authorization(subscription.endpoint, config),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "60",
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404 || response.status === 410) throw new ExpiredPushSubscription("The browser subscription has expired");
  if (!response.ok) throw new Error(`Web Push provider rejected the notification (HTTP ${response.status})`);
}

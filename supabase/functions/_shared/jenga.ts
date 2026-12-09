// Bank payouts through Equity Jenga (Finserve) PesaLink. The platform's Jenga account is debited and the landlord's bank account credited.
//
// IMPORTANT: written from Jenga's published API shape. Endpoint paths, field names and the signing string can differ between
// Jenga versions, so every path below can be overridden with a setting, and the whole flow MUST be proven in the Jenga sandbox
// (UAT) before real money moves. Nothing here ever logs a secret, a token or the signing key.

export class JengaError extends Error {
  /** ambiguous = we cannot tell whether Jenga acted (timeout, 5xx): never retry blindly. */
  constructor(message: string, public status = 0, public ambiguous = false, public detail?: string) { super(message); }
}

export interface JengaCreds {
  apiKey: string;            // sent as the Api-Key header when authenticating
  merchantCode: string;
  consumerSecret: string;
  sourceAccount: string;     // the platform's Equity account that funds payouts
  sourceName: string;        // the name on that account
  privateKeyPem: string;     // PKCS#8 RSA private key; its public half is uploaded in the Jenga portal
}

export interface PesalinkRequest {
  reference: string;         // our originator id: unique per attempt
  amount: number;            // whole KES
  bankCode: string;
  accountNumber: string;
  accountName: string;
  description: string;
  date: string;              // yyyy-mm-dd
}

export interface JengaPayoutAck {
  transactionId: string;
  /** success: Jenga reports the transfer done. pending: accepted, final answer comes by callback (or the stale sweep flags it). */
  outcome: "success" | "pending";
}

export interface JengaApi { pesalink(c: JengaCreds, r: PesalinkRequest): Promise<JengaPayoutAck> }

export interface JengaPaths { auth: string; pesalink: string }
const DEFAULT_PATHS: JengaPaths = {
  auth: "/authentication/api/v3/authenticate/merchant",
  pesalink: "/v3-apis/transaction-api/v3.0/remittance/pesalinkacc",
};

export const jengaBaseUrl = (env: string) => (env === "production" ? "https://api.finserve.africa" : "https://uat.finserve.africa");

/** The string Jenga expects to be signed for a PesaLink-to-account transfer: amount + currency + reference + destination name + source account. */
export const pesalinkSigningText = (c: JengaCreds, r: PesalinkRequest) => `${r.amount}KES${r.reference}${r.accountName}${c.sourceAccount}`;

export function buildPesalinkBody(c: JengaCreds, r: PesalinkRequest) {
  if (!Number.isInteger(r.amount) || r.amount < 1) throw new JengaError("Invalid amount");
  if (!/^[0-9]{2,3}$/.test(r.bankCode)) throw new JengaError("Invalid bank code");
  if (!/^[0-9]{5,20}$/.test(r.accountNumber)) throw new JengaError("Invalid account number");
  return {
    source: { countryCode: "KE", name: c.sourceName, accountNumber: c.sourceAccount },
    destination: { type: "bank", countryCode: "KE", name: r.accountName, bankCode: r.bankCode, accountNumber: r.accountNumber },
    transfer: { type: "PesaLink", amount: String(r.amount), currencyCode: "KES", reference: r.reference, date: r.date, description: r.description.slice(0, 50) },
  };
}

const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

/** SHA256 with RSA, base64: how Jenga checks that a request really came from us. The key must be PKCS#8 ("BEGIN PRIVATE KEY"). */
export async function signRsaSha256(privateKeyPem: string, text: string): Promise<string> {
  if (/BEGIN RSA PRIVATE KEY/.test(privateKeyPem)) {
    throw new JengaError("The Jenga signing key must be PKCS#8. Convert it with: openssl pkcs8 -topk8 -nocrypt -in key.pem -out key-pkcs8.pem");
  }
  const body = privateKeyPem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  if (!body) throw new JengaError("The Jenga signing key is missing");
  const der = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(text)));
}

export function createJenga(env: string, fetchImpl: typeof fetch = fetch, paths: Partial<JengaPaths> = {}): JengaApi {
  const base = jengaBaseUrl(env);
  const p = { ...DEFAULT_PATHS, ...paths };
  let cached: { key: string; token: string; expires: number } | null = null;

  async function send(url: string, init: RequestInit): Promise<{ status: number; json: Record<string, unknown> }> {
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(25_000) });
    } catch {
      throw new JengaError("Could not reach Jenga", 0, true);
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  async function token(c: JengaCreds): Promise<string> {
    const key = `${c.merchantCode}:${c.apiKey.slice(-6)}`;
    if (cached && cached.key === key && cached.expires > Date.now() + 30_000) return cached.token;
    const { status, json } = await send(`${base}${p.auth}`, {
      method: "POST", headers: { "Content-Type": "application/json", "Api-Key": c.apiKey },
      body: JSON.stringify({ merchantCode: c.merchantCode, consumerSecret: c.consumerSecret }),
    });
    const access = typeof json.accessToken === "string" ? json.accessToken : typeof json.access_token === "string" ? json.access_token : "";
    if (status >= 500) throw new JengaError("Jenga is unavailable", status, false);                     // nothing was sent yet: safe to retry
    if (status !== 200 || !access) throw new JengaError("Jenga sign-in failed", status, false);
    const ttl = Number(json.expiresIn ?? json.expires_in ?? 3000);
    cached = { key, token: access, expires: Date.now() + Math.max(60, Math.min(ttl, 3300)) * 1000 };
    return access;
  }

  return {
    async pesalink(c, r) {
      const body = buildPesalinkBody(c, r);
      const signature = await signRsaSha256(c.privateKeyPem, pesalinkSigningText(c, r));
      const access = await token(c);
      const { status, json } = await send(`${base}${p.pesalink}`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${access}`, signature },
        body: JSON.stringify(body),
      });
      if (status >= 500) throw new JengaError("Jenga could not confirm the transfer", status, true);      // may or may not have been processed
      const data = (json.data ?? {}) as Record<string, unknown>;
      const txId = String(data.transactionId ?? data.transactionReference ?? json.transactionId ?? "");
      if (status === 401 || status === 403) { cached = null; throw new JengaError("Jenga rejected our credentials", status, false); }
      if (status >= 400 || json.status === false) {
        throw new JengaError("Jenga did not accept the transfer", status, false, String(json.message ?? json.error ?? "").slice(0, 200));
      }
      if (!txId) throw new JengaError("Jenga answered without a transaction id", status, true);             // accepted but untraceable: a person must check
      const state = String(data.status ?? json.status ?? "").toUpperCase();
      return { transactionId: txId, outcome: ["SUCCESS", "SUCCESSFUL", "COMPLETED", "PROCESSED"].includes(state) ? "success" : "pending" };
    },
  };
}

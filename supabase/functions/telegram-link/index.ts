import { adminClient, handle, HttpError, readJson, requireAdmin } from "../_shared/http.ts";
import { fromDb } from "../_shared/ops.ts";
import { randomToken } from "../_shared/text.ts";

async function hashToken(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(handle(async (req) => {
  const admin = await requireAdmin(req);
  const body = await readJson(req);
  if (body.action === "revoke") {
    const { data, error } = await adminClient().rpc("admin_telegram_revoke_link", { p_profile: admin.id });
    if (error) throw fromDb(error);
    return { revoked: data === true };
  }
  if (body.action !== undefined && body.action !== "create") throw new HttpError(400, "Unknown Telegram link action");
  const token = randomToken(32);
  const { data, error } = await adminClient().rpc("admin_telegram_issue_link_token", {
    p_profile: admin.id,
    p_token_hash: await hashToken(token),
  });
  if (error) throw fromDb(error);
  return { token, expiresAt: data };
}));

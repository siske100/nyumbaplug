import { adminClient, handle, HttpError, readJson, requireUser, userClient } from "../_shared/http.ts";

// A landlord closes their own account. Three outcomes, all explained in plain words:
//   - something still blocks it (tenants, a payout in flight): nothing changes, the reasons are returned
//   - no financial records exist: the account and its data are deleted
//   - records we must keep exist: the request is written down for our team, and the account stays until it is closed by hand
// The person must type DELETE, and a password account must give its current password again.
Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const body = await readJson(req);
  if (body.confirm !== "DELETE") throw new HttpError(400, "Type DELETE to confirm");
  const me = userClient(req);
  const { data: p } = await me.from("profiles").select("role").single();
  if (p?.role !== "landlord") throw new HttpError(403, "Only landlord accounts can be closed here");

  const viaPassword = (user.app_metadata?.providers as string[] | undefined ?? [user.app_metadata?.provider as string]).includes("email");
  const admin = adminClient();
  if (viaPassword) {
    if (typeof body.password !== "string" || body.password.length === 0 || !user.email) throw new HttpError(400, "Enter your password to confirm");
    // A throwaway client, so this check never touches the real session.
    const { createClient } = await import("npm:@supabase/supabase-js@2");
    const probe = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
    const captchaToken = req.headers.get("x-captcha-token");
    const { error } = await probe.auth.signInWithPassword({ email: user.email, password: body.password, ...(captchaToken ? { options: { captchaToken } } : {}) });
    if (error) throw new HttpError(403, "That password is not right");
  }

  const { data: blockers, error: bErr } = await admin.rpc("account_deletion_blockers", { p_user: user.id });
  if (bErr) throw new HttpError(500, "Something went wrong. Please try again.");
  if (Array.isArray(blockers) && blockers.length > 0) return { state: "blocked", reasons: blockers };

  const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
  if (!delErr) return { state: "deleted" };
  // 23503 / foreign key: payments, payouts or houses still point at this person. Those records must be kept.
  const { error: reqErr } = await me.rpc("request_account_deletion");
  if (reqErr) throw new HttpError(500, "Something went wrong. Please try again.");
  return { state: "requested" };
}));

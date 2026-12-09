import { validateKycFile } from "@rh/shared";
import { ApiError } from "@/lib/queryClient";
import { captcha } from "@/lib/captcha";
import { recoveryLink, supabase } from "@/lib/supabase";
import { adminApi } from "./adminSupabase";
import { callFunction, currentUserId, dbError, toListing } from "./helpers";
import { ambassadorApi } from "./ambassadorSupabase";
import { chatApi } from "./chatSupabase";
import { landlordApi } from "./landlordSupabase";
import { marketplaceApi } from "./marketplaceSupabase";
import { tenantApi, siteApi } from "./tenantSupabase";
import type { AccountActivity, AccountDeletion, Api, LandlordState, Role, Session, SupportMessage } from "./types";

const MAX_KYC_ATTEMPTS = 3;

/** One place that turns an Auth failure into something a person can act on. */
function authFailure(error: { status?: number; message: string; name?: string }, fallback: string): ApiError {
  if (error.status === 429 || /rate limit|too many/i.test(error.message)) return new ApiError(429, "Too many attempts. Please wait a few minutes and try again.");
  if (error.name === "AuthRetryableFetchError" || /failed to fetch|network|load failed/i.test(error.message)) return new ApiError(0, "We could not reach the server. Check your connection and try again.");
  return new ApiError(error.status && error.status >= 500 ? 503 : 400, fallback);
}

async function adminMfaState(): Promise<"ok" | "enroll" | "challenge"> {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (data?.currentLevel === "aal2") return "ok";
  const { data: f } = await supabase.auth.mfa.listFactors();
  return (f?.totp?.length ?? 0) > 0 ? "challenge" : "enroll";   // totp lists only verified factors
}

function isRole(role: string): role is Role {
  return role === "landlord" || role === "tenant" || role === "admin" || role === "marketer" || role === "client" || role === "ambassador";
}

async function loadSession(): Promise<Session | null> {
  const { data: auth } = await supabase.auth.getSession();
  const user = auth.session?.user;
  if (!user) return null;
  const { data: p, error } = await supabase.from("profiles")
    .select("id, role, full_name, email, phone, phone_verified, landlord_state").eq("id", user.id).single();
  if (error || !p) throw dbError(error ?? { message: "no profile", code: "PGRST301" });

  if (!isRole(p.role)) {
    await supabase.auth.signOut();
    throw new ApiError(403, "This account type is no longer supported. Contact customer care for help.");
  }
  const role = p.role;
  let onHold = false;
  if (role === "tenant") {
    // The database hides a tenancy from its tenant when the landlord is expired or suspended.
    const { count } = await supabase.from("tenancies").select("id", { count: "exact", head: true });
    onHold = (count ?? 0) === 0;
  }
  const { data: marketer } = role === "marketer"
    ? await supabase.from("marketplace_marketers").select("status").eq("marketer_id", user.id).maybeSingle()
    : { data: null };
  return {
    userId: p.id, role, name: p.full_name ?? user.email ?? "there", email: p.email ?? undefined, phone: p.phone, phoneVerified: Boolean(p.phone_verified),
    landlordState: (p.landlord_state as LandlordState | null) ?? undefined, landlordOnHold: onHold,
    marketerActive: role === "marketer" ? marketer?.status === "active" : undefined,
    mfa: role === "admin" || role === "ambassador" ? await adminMfaState() : undefined,
  };
}

/** "Chrome on Windows", read from the browser. It is a label for the person, never used to decide anything. */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "this device";
  return `${browser} on ${os}`;
}
const ACTIVITY = new Set<string>(["password_changed", "profile_updated", "account_deletion_requested"]);

const accountApi: Api["account"] = {
  async profile() {
    const { data, error } = await supabase.rpc("my_profile_details");
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    if (error || !row) throw dbError(error ?? { message: "no profile", code: "PGRST116" });
    return {
      fullName: String(row.full_name ?? ""), businessName: (row.business_name as string | null) ?? null, email: String(row.email ?? ""),
      phone: (row.phone as string | null) ?? null, phoneVerified: Boolean(row.phone_verified),
    };
  },
  async updateProfile({ fullName, businessName, phone }) {
    const current = await accountApi.profile();
    const { error } = await supabase.rpc("update_my_profile", { p_name: fullName, p_business: businessName });
    if (error) throw dbError(error);
    const wanted = phone.replace(/[\s-]/g, "");
    const same = wanted === "" || wanted.replace(/^\+254/, "0").replace(/^254/, "0") === current.phone;
    // A verified number is locked: it is what rent reminders and payments are tied to. Only an unverified one can be corrected here.
    if (!same && !current.phoneVerified) {
      const r = await supabase.rpc("set_my_phone", { p_phone: wanted });
      if (r.error) throw dbError(r.error);
    }
  },
  async security() {
    const { data, error } = await supabase.auth.getUser();
    const user = data.user;
    if (error || !user) throw new ApiError(401, "Sign in to continue");
    const providers = (user.app_metadata?.providers as string[] | undefined) ?? [user.app_metadata?.provider as string | undefined].filter(Boolean) as string[];
    const hasPassword = providers.includes("email");
    const { data: rows } = await supabase.rpc("my_account_activity");
    const activity = ((rows ?? []) as { at: string; action: string }[]).filter((r) => ACTIVITY.has(r.action)).map((r) => ({ at: r.at, action: r.action as AccountActivity["action"] }));
    return {
      email: user.email ?? "", emailConfirmed: Boolean(user.email_confirmed_at),
      signInMethod: hasPassword ? "password" : "google", canChangePassword: hasPassword,
      device: { label: deviceLabel(), signedInAt: user.last_sign_in_at ?? null }, activity,
    };
  },
  async changePassword(current, next) {
    const { data } = await supabase.auth.getUser();
    const user = data.user;
    if (!user?.email) throw new ApiError(401, "Sign in to continue");
    const providers = (user.app_metadata?.providers as string[] | undefined) ?? [];
    if (!providers.includes("email")) throw new ApiError(403, "Your sign-in is managed by Google, so there is no password to change here.");
    // Prove it is really them: the current password has to work again before a new one is accepted.
    const captchaToken = captcha.take();
    const check = await supabase.auth.signInWithPassword({ email: user.email, password: current, ...(captchaToken ? { options: { captchaToken } } : {}) });
    if (check.error) {
      if (check.error.status === 429 || check.error.name === "AuthRetryableFetchError") throw authFailure(check.error, "We could not check your current password.");
      throw new ApiError(400, "Your current password is not right.");
    }
    const { error } = await supabase.auth.updateUser({ password: next });
    if (error) {
      if (/same|different from the old/i.test(error.message)) throw new ApiError(400, "Choose a password you have not used before.");
      if (/password/i.test(error.message) && (error.status ?? 400) < 500) throw new ApiError(400, "That password is too weak. Use at least 10 characters with letters and numbers.");
      throw authFailure(error, "We could not save the new password. Please try again.");
    }
    await supabase.rpc("record_my_password_change");
    await supabase.auth.signOut({ scope: "others" });
  },
  async deleteAccount({ confirm, password }) {
    const result = await callFunction<AccountDeletion>("account-delete", { confirm, ...(password ? { password } : {}) });
    if (result.state === "deleted") await supabase.auth.signOut();
    return result;
  },
};

export const supabaseApi: Api = {
  getSession: loadSession,

  async signInWithPassword(email, password) {
    const captchaToken = captcha.take();
    const { error } = await supabase.auth.signInWithPassword({ email, password, ...(captchaToken ? { options: { captchaToken } } : {}) });
    if (error) {
      if (/not confirmed/i.test(error.message)) throw new ApiError(403, "Please confirm your email first");
      if (error.status === 429 || error.name === "AuthRetryableFetchError") throw authFailure(error, "Invalid email or password");
      throw new ApiError(401, "Invalid email or password");            // one message for every other failure
    }
    const s = await loadSession();
    if (!s) throw new ApiError(401, "Invalid email or password");
    return s;
  },

  async signInWithGoogle() {
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${location.origin}/sign-in` } });
    if (error) throw new ApiError(500, "Google sign-in is not available right now");
  },

  async signUpLandlord({ name, email, phone, password, ref }) {
    const captchaToken = captcha.take();
    const { error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name, phone, ...(ref ? { ref } : {}) }, emailRedirectTo: location.origin, ...(captchaToken ? { captchaToken } : {}) } });
    if (error) throw new ApiError(400, /password/i.test(error.message) ? error.message : "We could not create the account. Check your details and try again.");
    // An email that is already registered looks identical to a new one, so nobody can discover who has an account.
  },
  async signUpMarketplace({ name, email, phone, password }, role) {
    const captchaToken = captcha.take();
    const { error } = await supabase.auth.signUp({
      email, password, options: { data: { full_name: name, phone, requested_role: role }, emailRedirectTo: location.origin, ...(captchaToken ? { captchaToken } : {}) },
    });
    if (error) throw new ApiError(400, /password/i.test(error.message) ? error.message : "We could not create the account. Check your details and try again.");
  },

  async verifyEmailCode(email, code) {
    const { error } = await supabase.auth.verifyOtp({ email, token: code, type: "signup" });
    if (error) throw authFailure(error, "That code is not right or has expired");
    await callFunction("email-verified-sync");
    return loadSession();
  },
  async resendEmailCode(email) {
    const { error } = await supabase.auth.resend({ type: "signup", email });
    if (error) throw new ApiError(429, "Please wait a minute before asking for another code");
  },
  async syncEmailVerified() { await callFunction("email-verified-sync"); },

  async requestPasswordReset(email, token) {
    const captchaToken = token ?? captcha.take();
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${location.origin}/reset-password`,
      ...(captchaToken ? { captchaToken } : {}),
    });
    // Auth answers the same for an unknown address, so a success here never confirms that an account exists.
    if (error) throw authFailure(error, "We could not send the code. Check the email address and try again.");
  },
  async verifyPasswordResetCode(email, code) {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code, type: "recovery" });
    if (error) throw authFailure(error, "That code is not right or has expired. Ask for a new one.");
  },
  async setNewPassword(password) {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      if (/same|different from the old/i.test(error.message)) throw new ApiError(400, "Choose a password you have not used before.");
      if (/password/i.test(error.message) && (error.status ?? 400) < 500) throw new ApiError(400, "That password is too weak. Use at least 10 characters with letters and numbers.");
      throw authFailure(error, "We could not save the new password. Please try again.");
    }
    await supabase.auth.signOut({ scope: "others" });   // anyone else signed in with the old password is out
    return loadSession();
  },
  watchPasswordRecovery(onRecovery) {
    if (recoveryLink.seen) queueMicrotask(onRecovery);
    const { data } = supabase.auth.onAuthStateChange((event) => { if (event === "PASSWORD_RECOVERY") onRecovery(); });
    return () => data.subscription.unsubscribe();
  },

  async setMyPhone(phone) {
    const { error } = await supabase.rpc("set_my_phone", { p_phone: phone });
    if (error) throw dbError(error);
  },
  sendPhoneCode: () => callFunction<{ expiresAt: string }>("phone-code-send"),
  async verifyPhoneCode(code) { return (await callFunction<{ verified: boolean }>("phone-code-verify", { code })).verified; },

  async kycStatus() {
    const { data, error } = await supabase.from("kyc_submissions").select("status, reject_reason, attempt").order("attempt", { ascending: false });
    if (error) throw dbError(error);
    const last = data?.[0];
    return { attemptsUsed: data?.length ?? 0, maxAttempts: MAX_KYC_ATTEMPTS, lastRejection: last?.status === "rejected" ? (last.reject_reason ?? "Documents were not accepted") : null };
  },

  async submitKyc({ nationalId, kraPin, idFront, idBack, kra }) {
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth.user?.id;
    if (!uid) throw new ApiError(401, "Sign in to continue");

    const prepared = [];
    for (const [label, file] of [["id-front", idFront], ["id-back", idBack], ["kra", kra]] as const) {
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const check = validateKycFile(file, head);
      if (!check.ok) throw new ApiError(422, `${label.replace("-", " ")}: ${check.reason}`);
      prepared.push({ file, mime: check.mime, path: `${uid}/${crypto.randomUUID()}-${label}.${check.ext}` });
    }
    for (const p of prepared) {
      const { error } = await supabase.storage.from("kyc-documents").upload(p.path, p.file, { contentType: p.mime, upsert: false });
      if (error) throw new ApiError(400, "We could not upload your documents. Check your connection and try again.");
    }
    const { error } = await supabase.rpc("submit_kyc", { p_national_id: nationalId, p_kra_pin: kraPin, p_front: prepared[0]!.path, p_back: prepared[1]!.path, p_kra: prepared[2]!.path });
    if (error) throw dbError(error);
  },

  async signOut() { await supabase.auth.signOut(); },

  async mfaBegin() {
    if ((await adminMfaState()) === "challenge") {
      const { data } = await supabase.auth.mfa.listFactors();
      const id = data?.totp?.[0]?.id;
      if (!id) throw new ApiError(500, "Something went wrong. Please try again.");
      return { mode: "challenge" as const, factorId: id };
    }
    const { data: all } = await supabase.auth.mfa.listFactors();
    for (const f of all?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator" });
    if (error || !data) throw new ApiError(500, "We could not start the authenticator setup. Try again.");
    return { mode: "enroll" as const, factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
  },
  async mfaVerify(factorId, code) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) throw new ApiError(400, "That code is not right. Try the newest code in your app.");
  },
  admin: adminApi,
  chat: chatApi,

  async listListings(filters) {
    let q = supabase.from("public_listings").select("*").order("rent_amount");
    if (filters.county) q = q.eq("county", filters.county);
    if (filters.type) q = q.eq("house_type", filters.type);
    if (filters.minRent !== undefined) q = q.gte("rent_amount", filters.minRent);
    if (filters.maxRent !== undefined) q = q.lte("rent_amount", filters.maxRent);
    const { data, error } = await q;
    if (error) throw dbError(error);
    const listings = data ?? [];
    if (!listings.length) return [];
    const { data: photos, error: photosError } = await supabase.from("public_listing_photos")
      .select("house_id, storage_path").in("house_id", listings.map((row) => row.id)).order("position");
    if (photosError) throw dbError(photosError);
    const coverByHouse = new Map<string, string>();
    for (const photo of photos ?? []) {
      if (!coverByHouse.has(photo.house_id)) {
        coverByHouse.set(photo.house_id, supabase.storage.from("house-photos").getPublicUrl(photo.storage_path).data.publicUrl);
      }
    }
    return listings.map((row) => ({ ...toListing(row), coverPhoto: coverByHouse.get(row.id) }));
  },

  support: {
    async submit(message) {
      const { error } = await supabase.rpc("submit_support_request", { p_message: message.trim() });
      if (error) throw dbError(error);
    },
    async mine() {
      const userId = await currentUserId();
      const { data, error } = await supabase.from("support_requests").select("id, message, admin_response, admin_responded_at, status, created_at")
        .eq("user_id", userId).order("created_at", { ascending: false }).limit(50);
      if (error) throw dbError(error);
      return (data ?? []).map((row) => ({
        id: row.id, message: row.message, adminResponse: row.admin_response, adminRespondedAt: row.admin_responded_at,
        status: row.status as "open" | "resolved", createdAt: row.created_at,
      }));
    },
    async messages(requestId) {
      const { data, error } = await supabase.rpc("support_request_messages", { p_request: requestId });
      if (error) throw dbError(error);
      return ((data ?? []) as Record<string, unknown>[]).map((row): SupportMessage => ({
        id: String(row.id), requestId: String(row.request_id), authorId: (row.author_id as string | null) ?? null,
        authorName: String(row.author_name ?? "Account"),
        authorRole: String(row.author_role ?? "admin") as SupportMessage["authorRole"],
        body: String(row.body ?? ""), source: row.source as SupportMessage["source"], createdAt: String(row.created_at),
      }));
    },
    async reply(requestId, message) {
      const { error } = await supabase.rpc("submit_support_message", { p_request: requestId, p_message: message.trim() });
      if (error) throw dbError(error);
    },
  },

  landlord: landlordApi,
  ambassador: ambassadorApi,
  marketplace: marketplaceApi,
  tenant: tenantApi,
  site: siteApi,
  account: accountApi,
};

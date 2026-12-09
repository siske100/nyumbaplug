import { DEFAULT_PLAN, validateKycFile, isPlanCode, type PlanCode } from "@rh/shared";
import { ApiError } from "@/lib/queryClient";
import { supabase } from "@/lib/supabase";
import { dbError } from "./helpers";
import type { AmbassadorApi, AmbassadorCommission, AmbassadorReferral, AmbassadorStatement, AmbassadorSummary, AmbassadorStatus, ReferralStage } from "./types";

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** Every call here needs the authenticator code; the database refuses it otherwise. Ambassadors only ever receive their own figures and masked names. */
export const ambassadorApi: AmbassadorApi = {
  async summary(): Promise<AmbassadorSummary> {
    const { data, error } = await supabase.rpc("my_ambassador");
    if (error) throw dbError(error);
    const r = data as Row; const f = (r.funnel ?? {}) as Row;
    return {
      status: r.status as AmbassadorStatus, code: str(r.code), area: str(r.area), payoutPhone: str(r.payoutPhone), payoutHoldUntil: str(r.payoutHoldUntil),
      submitted: r.submitted === true, reviewNote: str(r.reviewNote), suspendedReason: str(r.suspendedReason),
      activeClients: num(r.activeClients), rateBp: num(r.rateBp), nextTierAt: r.nextTierAt === null ? null : num(r.nextTierAt), nextTierRateBp: r.nextTierRateBp === null ? null : num(r.nextTierRateBp),
      funnel: { signedUp: num(f.signedUp), settingUp: num(f.settingUp), verified: num(f.verified), trial: num(f.trial), paying: num(f.paying), lapsed: num(f.lapsed) },
      accruedKes: num(r.accruedKes), preparedKes: num(r.preparedKes), paidKes: num(r.paidKes), thisMonthKes: num(r.thisMonthKes),
    };
  },
  async referrals(): Promise<AmbassadorReferral[]> {
    const { data, error } = await supabase.rpc("my_referrals");
    if (error) throw dbError(error);
    return (data as Row[]).map((r) => ({ name: String(r.masked_name), plan: (isPlanCode(r.plan_code) ? r.plan_code : DEFAULT_PLAN) as PlanCode, stage: r.stage as ReferralStage, since: String(r.since) }));
  },
  async statements(): Promise<AmbassadorStatement[]> {
    const { data, error } = await supabase.rpc("my_statements");
    if (error) throw dbError(error);
    return (data as Row[]).map((r) => ({ id: String(r.id), month: String(r.period_month), amount: num(r.amount_kes), entries: num(r.entries), status: r.status as AmbassadorStatement["status"], ref: str(r.mpesa_ref), paidAt: str(r.paid_at) }));
  },
  async commissions(): Promise<AmbassadorCommission[]> {
    const { data, error } = await supabase.rpc("my_commissions", { p_limit: 100 });
    if (error) throw dbError(error);
    return (data as Row[]).map((r) => ({ month: String(r.month), name: String(r.masked_name ?? "Landlord"), base: num(r.base_kes), rateBp: num(r.rate_bp), amount: num(r.amount_kes), status: r.status as AmbassadorCommission["status"] }));
  },
  async apply({ nationalId, kraPin, area, payoutPhone, idFront, idBack, agree }) {
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth.user?.id;
    if (!uid) throw new ApiError(401, "Sign in to continue");
    const prepared = [];
    for (const [label, file] of [["id-front", idFront], ["id-back", idBack]] as const) {
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const check = validateKycFile(file, head);
      if (!check.ok) throw new ApiError(422, `${label.replace("-", " ")}: ${check.reason}`);
      prepared.push({ file, mime: check.mime, path: `${uid}/${crypto.randomUUID()}-${label}.${check.ext}` });
    }
    for (const p of prepared) {
      const { error } = await supabase.storage.from("kyc-documents").upload(p.path, p.file, { contentType: p.mime, upsert: false });
      if (error) throw new ApiError(400, "We could not upload your documents. Check your connection and try again.");
    }
    const { error } = await supabase.rpc("submit_ambassador_application", {
      p_national_id: nationalId, p_kra_pin: kraPin, p_area: area, p_payout_phone: payoutPhone, p_front: prepared[0]!.path, p_back: prepared[1]!.path, p_agree: agree,
    });
    if (error) throw dbError(error);
  },
  async setPayoutPhone(phone) {
    const { error } = await supabase.rpc("set_ambassador_payout_phone", { p_phone: phone });
    if (error) throw dbError(error);
  },
};

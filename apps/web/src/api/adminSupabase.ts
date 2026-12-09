import { DEFAULT_PLAN, isPlanCode, type PlanCode } from "@rh/shared";
import { ApiError } from "@/lib/queryClient";
import { supabase } from "@/lib/supabase";
import { callFunction, dbError } from "./helpers";
import type { AdminAmbassador, AdminApi, AdminDashboardData, AdminKyc, AdminLandlord, AdminPayment, AdminPayout, AdminPayoutDestination, AdminStatement, AmbassadorStatus, LandlordState, MarketplaceSettlement, RiskAction, RiskFlag, SupportMessage, SupportRequest, TelegramLinkCode } from "./types";

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);

export const adminApi: AdminApi = {
  async dashboard(): Promise<AdminDashboardData> {
    const { data: summary, error } = await supabase.from("admin_dashboard_summary").select("total_properties, total_revenue").maybeSingle();
    if (error) throw dbError(error);
    const s = summary as Row | null;
    if (!s) throw new ApiError(403, "Admin dashboard data is unavailable for this account");
    return {
      totalProperties: num(s.total_properties),
      totalRevenue: num(s.total_revenue),
    };
  },

  async landlords() {
    const { data, error } = await supabase.from("admin_landlord_overview")
      .select("landlord_id, full_name, email, phone, landlord_state, units, monthly_price, period_end, days_left, sub_status, suspended_reason, last_reminder_at, plan_code, is_trial")
      .order("full_name");
    if (error) throw dbError(error);
    return (data as Row[]).map((r): AdminLandlord => ({
      id: r.landlord_id as string, name: (r.full_name as string) ?? "(no name)", email: (r.email as string) ?? "", phone: (r.phone as string | null) ?? null,
      state: r.landlord_state as LandlordState, units: num(r.units), monthlyPrice: num(r.monthly_price),
      periodEnd: (r.period_end as string | null) ?? null, daysLeft: r.days_left === null || r.days_left === undefined ? null : num(r.days_left),
      subStatus: (r.sub_status as string | null) ?? null, suspendedReason: (r.suspended_reason as string | null) ?? null,
      lastReminderAt: (r.last_reminder_at as string | null) ?? null,
      planCode: (isPlanCode(r.plan_code) ? r.plan_code : DEFAULT_PLAN) as PlanCode, isTrial: r.is_trial === true,
    }));
  },

  async riskFlags() {
    const { data, error } = await supabase.from("admin_risk_flags")
      .select("id, kind, severity, subject_kind, subject_id, status, last_note, created_at, subject_name, subject_email, related_name, detail")
      .order("created_at", { ascending: false }).limit(200);
    if (error) throw dbError(error);
    return (data as Row[]).map((r): RiskFlag => ({
      id: r.id as string, kind: r.kind as string, severity: r.severity as RiskFlag["severity"], subjectKind: r.subject_kind as string,
      subjectId: (r.subject_id as string | null) ?? null, status: r.status as RiskFlag["status"], note: (r.last_note as string | null) ?? null,
      at: r.created_at as string, subjectName: (r.subject_name as string | null) ?? null, subjectEmail: (r.subject_email as string | null) ?? null,
      relatedName: (r.related_name as string | null) ?? null,
      matched: Array.isArray((r.detail as Row | null)?.matched) ? ((r.detail as Row).matched as string[]) : [],
    }));
  },
  async ambassadors() {
    const { data, error } = await supabase.from("admin_ambassadors").select("*").order("created_at", { ascending: false }).limit(500);
    if (error) throw dbError(error);
    const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
    return (data as Row[]).map((r): AdminAmbassador => ({
      id: r.id as string, name: (r.full_name as string | null) ?? "", email: (r.email as string | null) ?? "", phone: s(r.phone), status: r.status as AmbassadorStatus, code: s(r.code), area: s(r.area),
      nationalId: s(r.national_id), kraPin: s(r.kra_pin), payoutPhone: s(r.payout_phone), payoutHoldUntil: s(r.payout_hold_until),
      idFrontPath: s(r.id_front_path), idBackPath: s(r.id_back_path), submittedAt: s(r.submitted_at), reviewNote: s(r.review_note), suspendedReason: s(r.suspended_reason),
      referrals: Number(r.referrals ?? 0), activeClients: Number(r.active_clients ?? 0), accruedKes: Number(r.accrued_kes ?? 0), paidKes: Number(r.paid_kes ?? 0), createdAt: r.created_at as string,
    }));
  },
  async ambassadorStatements() {
    const { data, error } = await supabase.from("admin_commission_statements").select("*").order("created_at", { ascending: false }).limit(300);
    if (error) throw dbError(error);
    const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
    return (data as Row[]).map((r): AdminStatement => ({
      id: r.id as string, ambassadorId: r.ambassador_id as string, name: (r.full_name as string | null) ?? "", ambassadorStatus: r.ambassador_status as AmbassadorStatus,
      month: String(r.period_month), amount: Number(r.amount_kes), entries: Number(r.entries), status: r.status as AdminStatement["status"],
      payoutPhone: s(r.payout_phone), currentPayoutPhone: s(r.current_payout_phone), payoutHoldUntil: s(r.payout_hold_until),
      mpesaRef: s(r.mpesa_ref), approvedAt: s(r.approved_at), paidAt: s(r.paid_at), createdAt: r.created_at as string,
    }));
  },
  async verifyAmbassador(id: string, note: string) { const { error } = await supabase.rpc("admin_verify_ambassador", { p_id: id, p_note: note }); if (error) throw dbError(error); },
  async returnApplication(id: string, reason: string) { const { error } = await supabase.rpc("admin_return_application", { p_id: id, p_reason: reason }); if (error) throw dbError(error); },
  async authorizeAmbassador(id: string) { const { data, error } = await supabase.rpc("admin_authorize_ambassador", { p_id: id }); if (error) throw dbError(error); return String(data); },
  async suspendAmbassador(id: string, reason: string) { const { error } = await supabase.rpc("admin_suspend_ambassador", { p_id: id, p_reason: reason }); if (error) throw dbError(error); },
  async reinstateAmbassador(id: string) { const { error } = await supabase.rpc("admin_reinstate_ambassador", { p_id: id }); if (error) throw dbError(error); },
  async terminateAmbassador(id: string, reason: string) { const { error } = await supabase.rpc("admin_terminate_ambassador", { p_id: id, p_reason: reason }); if (error) throw dbError(error); },
  async prepareStatements(month: string) { const { data, error } = await supabase.rpc("admin_prepare_statements", { p_month: month }); if (error) throw dbError(error); return Number(data); },
  async approveStatement(id: string) { const { error } = await supabase.rpc("admin_approve_statement", { p_id: id }); if (error) throw dbError(error); },
  async markStatementPaid(id: string, ref: string) { const { error } = await supabase.rpc("admin_mark_statement_paid", { p_id: id, p_ref: ref }); if (error) throw dbError(error); },
  async voidStatement(id: string, reason: string) { const { error } = await supabase.rpc("admin_void_statement", { p_id: id, p_reason: reason }); if (error) throw dbError(error); },
  async reviewRiskFlag(id: string, action: RiskAction, note: string) {
    const { error } = await supabase.rpc("admin_review_flag", { p_flag: id, p_action: action, p_note: note });
    if (error) throw dbError(error);
  },

  async kycQueue() {
    const { data, error } = await supabase.from("admin_kyc_queue").select("*").eq("status", "pending").order("created_at");
    if (error) throw dbError(error);
    return (data as Row[]).map((r): AdminKyc => ({
      id: r.id as string, landlordId: r.landlord_id as string, name: (r.full_name as string) ?? "(no name)", email: (r.email as string) ?? "",
      phone: (r.phone as string | null) ?? null, nationalId: r.national_id as string, kraPin: r.kra_pin as string,
      frontPath: r.id_front_path as string, backPath: r.id_back_path as string, kraPath: r.kra_path as string,
      attempt: num(r.attempt), createdAt: r.created_at as string,
    }));
  },
  async kycFileUrl(path) {
    // A link that works for one minute, made only for the admin who asked.
    const { data, error } = await supabase.storage.from("kyc-documents").createSignedUrl(path, 60);
    if (error || !data) throw new ApiError(404, "We could not open that file");
    return data.signedUrl;
  },
  async reviewKyc(submissionId, approve, reason) {
    const { error } = await supabase.rpc("review_kyc", { p_submission: submissionId, p_approve: approve, p_reason: reason ?? null });
    if (error) throw dbError(error);
  },

  async suspend(landlordId, reason) {
    const { error } = await supabase.rpc("admin_suspend_landlord", { p_landlord: landlordId, p_reason: reason });
    if (error) throw dbError(error);
  },
  async resume(landlordId, mpesaRef, amount) {
    const { error } = await supabase.rpc("admin_resume_landlord", { p_landlord: landlordId, p_ref: mpesaRef, p_amount: amount });
    if (error) throw dbError(error);
  },
  async sendReminder(landlordId) { await callFunction("admin-send-reminder", { landlordId }); },
  async payments() {
    const { data, error } = await supabase.from("admin_subscription_payments").select("*").order("paid_at", { ascending: false }).limit(200);
    if (error) throw dbError(error);
    return (data as Row[]).map((r): AdminPayment => ({
      id: r.id as string, landlordId: r.landlord_id as string, landlordName: (r.full_name as string) ?? "(no name)",
      amount: num(r.amount_kes), ref: r.provider_ref as string, paidAt: r.paid_at as string, byAdmin: Boolean(r.recorded_by_admin),
    }));
  },

  async payouts() {
    const { data, error } = await supabase.from("admin_payouts").select("*").order("created_at", { ascending: false }).limit(100);
    if (error) throw dbError(error);
    return (data as Row[]).map((r): AdminPayout => ({
      id: r.id as string, landlordName: (r.full_name as string) ?? "(no name)", amount: num(r.amount), destinationKind: r.destination_kind as string, destination: r.destination as string,
      accountRef: (r.account_ref as string | null) ?? null, status: r.status as string, ref: (r.provider_ref as string | null) ?? null, at: r.created_at as string, paidAt: (r.paid_at as string | null) ?? null,
      rail: (r.rail as string | null) ?? null, needsReview: Boolean(r.needs_review), reviewReason: (r.review_reason as string | null) ?? null, attempts: num(r.attempts),
      bankName: (r.bank_name as string | null) ?? null, accountName: (r.account_name as string | null) ?? null, failureReason: (r.failure_reason as string | null) ?? null, providerDesc: (r.provider_desc as string | null) ?? null,
    }));
  },
  async payoutDestinations(): Promise<AdminPayoutDestination[]> {
    const { data, error } = await supabase.from("admin_platform_payout_destinations")
      .select("landlord_id, full_name, kind, destination, account_ref, updated_at, bank_name, account_name")
      .order("updated_at", { ascending: false });
    if (error) throw dbError(error);
    return (data as Row[]).map((r) => ({
      landlordId: r.landlord_id as string,
      landlordName: (r.full_name as string) ?? "(no name)",
      kind: r.kind as AdminPayoutDestination["kind"],
      destination: r.destination as string,
      accountRef: (r.account_ref as string | null) ?? null,
      bankName: (r.bank_name as string | null) ?? null,
      accountName: (r.account_name as string | null) ?? null,
      updatedAt: r.updated_at as string,
    }));
  },
  async markPayoutPaid(id, ref) {
    const { error } = await supabase.rpc("admin_mark_payout_paid", { p_payout: id, p_ref: ref });
    if (error) throw dbError(error);
  },
  async retryPayout(id) {
    const { error } = await supabase.rpc("admin_retry_payout", { p_payout: id });
    if (error) throw dbError(error);
  },
  async failPayout(id, reason) {
    const { error } = await supabase.rpc("admin_fail_payout", { p_payout: id, p_reason: reason });
    if (error) throw dbError(error);
  },
  async platformSettings() {
    const { data, error } = await supabase.rpc("admin_platform_settings");
    if (error) throw dbError(error);
    return Object.fromEntries(((data ?? []) as Row[]).map((r) => [r.key as string, r.value as string]));
  },
  async setPlatformSetting(key, value) {
    const { error } = await supabase.rpc("admin_set_platform_setting", { p_key: key, p_value: value });
    if (error) throw dbError(error);
  },
  async marketplaceSettlements(): Promise<MarketplaceSettlement[]> {
    const { data, error } = await supabase.from("admin_marketplace_settlements").select("*").order("viewing_date");
    if (error) throw dbError(error);
    return ((data ?? []) as Row[]).map((r) => ({
      id: r.id as string, date: r.viewing_date as string, timeWindow: r.time_window as string,
      amount: num(r.amount), status: r.status as MarketplaceSettlement["status"],
      bookingPhone: r.booking_phone as string, clientName: r.client_name as string,
      marketerName: r.marketer_name as string, marketerPhone: r.marketer_phone as string,
      marketerAmount: num(r.marketer_amount), platformFee: num(r.platform_fee),
    }));
  },
  async settleMarketplaceBooking(id, action, ref) {
    const { error } = await supabase.rpc("admin_settle_marketplace_booking", {
      p_booking: id, p_action: action, p_ref: ref,
    });
    if (error) throw dbError(error);
  },
  async supportRequests() {
    const { data, error } = await supabase.rpc("admin_support_requests_with_replies");
    if (error) throw dbError(error);
    return ((data ?? []) as Row[]).map((r): SupportRequest => ({
      id: r.id as string, userId: r.user_id as string, name: (r.full_name as string) ?? "Account",
      email: (r.email as string) ?? "", role: r.role as SupportRequest["role"],
      message: r.message as string, adminResponse: (r.admin_response as string | null) ?? null,
      adminRespondedAt: (r.admin_responded_at as string | null) ?? null,
      status: r.status as SupportRequest["status"], createdAt: r.created_at as string,
    }));
  },
  async supportMessages(id: string) {
    const { data, error } = await supabase.rpc("support_request_messages", { p_request: id });
    if (error) throw dbError(error);
    return ((data ?? []) as Row[]).map((r): SupportMessage => ({
      id: r.id as string, requestId: r.request_id as string, authorId: (r.author_id as string | null) ?? null,
      authorName: String(r.author_name ?? "Account"), authorRole: String(r.author_role ?? "admin") as SupportMessage["authorRole"],
      body: String(r.body ?? ""), source: r.source as SupportMessage["source"], createdAt: String(r.created_at),
    }));
  },
  async replyToSupportRequest(id, response) {
    const { error } = await supabase.rpc("admin_reply_support_request", { p_request: id, p_response: response.trim() });
    if (error) throw dbError(error);
  },
  async updateSupportRequest(id, status) {
    const { error } = await supabase.rpc("admin_update_support_request", { p_request: id, p_status: status });
    if (error) throw dbError(error);
  },
  async sendManagementNotice(landlordId, title, body) {
    const { data, error } = await supabase.rpc("admin_send_management_notice", {
      p_landlord: landlordId, p_title: title, p_body: body,
    });
    if (error) throw dbError(error);
    if (typeof data !== "number") throw new ApiError(500, "The notice was sent, but its recipient count was unavailable");
    return data;
  },
  async createTelegramLink(): Promise<TelegramLinkCode> {
    return callFunction<TelegramLinkCode>("telegram-link", { action: "create" });
  },
  async revokeTelegramLink() {
    const result = await callFunction<{ revoked: boolean }>("telegram-link", { action: "revoke" });
    return result.revoked;
  },
};

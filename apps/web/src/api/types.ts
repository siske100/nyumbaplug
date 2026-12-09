import type { PlanCode } from "@rh/shared";
import type { County, HouseType } from "@/data/counties";

export type Role = "landlord" | "tenant" | "admin" | "marketer" | "client" | "ambassador";

/** Landlord journey: each step unlocks the next. Decided by the server, only displayed here. */
export type LandlordState =
  | "pending_email" | "pending_phone" | "pending_kyc" | "kyc_submitted"
  | "kyc_approved" | "active" | "expired" | "suspended";

export interface Session {
  userId: string;
  role: Role;
  name: string;
  email?: string;
  phone?: string | null;
  phoneVerified?: boolean;
  landlordState?: LandlordState;   // landlords only
  landlordOnHold?: boolean;        // tenants: their landlord is expired or suspended
  marketerActive?: boolean;        // marketers: activated by the server after the KES 699 payment
  mfa?: "ok" | "enroll" | "challenge";   // admins only: the authenticator code step
}

/** What the public may see. No landlord id, phone, email or exact location, ever. */
export interface PublicListing {
  id: string;
  title: string;
  county: County;
  town: string;
  type: HouseType;
  rent: number;
  deposit: number;
  vacant: number;
  total: number;
  amenities: string[];
  photoCount: number;
  coverPhoto?: string;
  verifiedLandlord: boolean;
}

export interface ListingFilters { county?: County; type?: HouseType; minRent?: number; maxRent?: number }
export interface LandlordHouse extends PublicListing { coverPhoto?: string }

export interface LandlordSummary {
  rentToday: number;
  vacantUnits: number;
  totalUnits: number;
  collectedPercent: number;
  subscriptionDaysLeft: number;
  next: { id: string; tone: "urgent" | "info"; title: string; detail: string }[];
}

export interface SignUpInput { name: string; email: string; phone: string; password: string; ref?: string }
export interface KycInput { nationalId: string; kraPin: string; idFront: File; idBack: File; kra: File }
export interface KycStatus { attemptsUsed: number; maxAttempts: number; lastRejection: string | null }

export type MfaChallenge =
  | { mode: "enroll"; factorId: string; qr: string; secret: string }
  | { mode: "challenge"; factorId: string };

export type VisitStatus = "new" | "contacted" | "scheduled" | "rescheduled" | "done" | "no_show" | "house_taken" | "cancelled";
export interface AdminLandlord {
  id: string; name: string; email: string; phone: string | null; state: LandlordState; units: number; monthlyPrice: number;
  periodEnd: string | null; daysLeft: number | null; subStatus: string | null; suspendedReason: string | null;
  lastReminderAt: string | null; planCode: PlanCode; isTrial: boolean;
}
export interface AdminKyc {
  id: string; landlordId: string; name: string; email: string; phone: string | null; nationalId: string; kraPin: string;
  frontPath: string; backPath: string; kraPath: string; attempt: number; createdAt: string;
}
export interface AdminPayment { id: string; landlordId: string; landlordName: string; amount: number; ref: string; paidAt: string; byAdmin: boolean }
export type PayoutKind = "mpesa_phone" | "till" | "paybill" | "bank";
export interface AdminPayout {
  id: string; landlordName: string; amount: number; destinationKind: string; destination: string; accountRef: string | null; status: string; ref: string | null; at: string; paidAt: string | null;
  rail: string | null; needsReview: boolean; reviewReason: string | null; attempts: number; bankName: string | null; accountName: string | null; failureReason: string | null; providerDesc: string | null;
}
export interface AdminPayoutDestination { landlordId: string; landlordName: string; kind: PayoutKind; destination: string; accountRef: string | null; bankName: string | null; accountName: string | null; updatedAt: string }
export interface AdminDashboardData {
  totalProperties: number;
  totalRevenue: number;
}
export interface SupportRequest {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  message: string;
  adminResponse: string | null;
  adminRespondedAt: string | null;
  status: "open" | "resolved";
  createdAt: string;
}
export interface SupportMessage {
  id: string;
  requestId: string;
  authorId: string | null;
  authorName: string;
  authorRole: Role;
  body: string;
  source: "website" | "telegram";
  createdAt: string;
}
export interface TelegramLinkCode { token: string; expiresAt: string }
export type AmbassadorStatus = "applied" | "verified" | "active" | "suspended" | "terminated";
export type ReferralStage = "setting_up" | "verified" | "trial" | "paying" | "lapsed" | "trial_ended";
export interface AmbassadorSummary {
  status: AmbassadorStatus; code: string | null; area: string | null; payoutPhone: string | null; payoutHoldUntil: string | null;
  submitted: boolean; reviewNote: string | null; suspendedReason: string | null;
  activeClients: number; rateBp: number; nextTierAt: number | null; nextTierRateBp: number | null;
  funnel: { signedUp: number; settingUp: number; verified: number; trial: number; paying: number; lapsed: number };
  accruedKes: number; preparedKes: number; paidKes: number; thisMonthKes: number;
}
export interface AmbassadorReferral { name: string; plan: PlanCode; stage: ReferralStage; since: string }
export interface AmbassadorStatement { id: string; month: string; amount: number; entries: number; status: "prepared" | "approved" | "paid"; ref: string | null; paidAt: string | null }
export interface AmbassadorCommission { month: string; name: string; base: number; rateBp: number; amount: number; status: "accrued" | "statemented" | "paid" | "cancelled" }
export interface AmbassadorApplication { nationalId: string; kraPin: string; area: string; payoutPhone: string; idFront: File; idBack: File; agree: boolean }
export interface AmbassadorApi {
  summary(): Promise<AmbassadorSummary>;
  referrals(): Promise<AmbassadorReferral[]>;
  statements(): Promise<AmbassadorStatement[]>;
  commissions(): Promise<AmbassadorCommission[]>;
  apply(input: AmbassadorApplication): Promise<void>;
  setPayoutPhone(phone: string): Promise<void>;
}
export interface AdminAmbassador {
  id: string; name: string; email: string; phone: string | null; status: AmbassadorStatus; code: string | null; area: string | null;
  nationalId: string | null; kraPin: string | null; payoutPhone: string | null; payoutHoldUntil: string | null;
  idFrontPath: string | null; idBackPath: string | null; submittedAt: string | null; reviewNote: string | null; suspendedReason: string | null;
  referrals: number; activeClients: number; accruedKes: number; paidKes: number; createdAt: string;
}
export interface AdminStatement {
  id: string; ambassadorId: string; name: string; ambassadorStatus: AmbassadorStatus; month: string; amount: number; entries: number;
  status: "prepared" | "approved" | "paid" | "void"; payoutPhone: string | null; currentPayoutPhone: string | null; payoutHoldUntil: string | null;
  mpesaRef: string | null; approvedAt: string | null; paidAt: string | null; createdAt: string;
}
export type RiskAction = "monitor" | "suspend" | "dismiss" | "reopen";
export interface RiskFlag {
  id: string; kind: string; severity: "low" | "medium" | "high"; subjectKind: string; subjectId: string | null;
  status: "open" | "monitoring" | "suspended" | "dismissed"; note: string | null; at: string;
  subjectName: string | null; subjectEmail: string | null; relatedName: string | null; matched: string[];
}
export interface AdminApi {
  dashboard(): Promise<AdminDashboardData>;
  landlords(): Promise<AdminLandlord[]>;
  kycQueue(): Promise<AdminKyc[]>;
  riskFlags(): Promise<RiskFlag[]>;
  ambassadors(): Promise<AdminAmbassador[]>;
  ambassadorStatements(): Promise<AdminStatement[]>;
  verifyAmbassador(id: string, note: string): Promise<void>;
  returnApplication(id: string, reason: string): Promise<void>;
  authorizeAmbassador(id: string): Promise<string>;
  suspendAmbassador(id: string, reason: string): Promise<void>;
  reinstateAmbassador(id: string): Promise<void>;
  terminateAmbassador(id: string, reason: string): Promise<void>;
  prepareStatements(month: string): Promise<number>;
  approveStatement(id: string): Promise<void>;
  markStatementPaid(id: string, ref: string): Promise<void>;
  voidStatement(id: string, reason: string): Promise<void>;
  reviewRiskFlag(id: string, action: RiskAction, note: string): Promise<void>;
  kycFileUrl(path: string): Promise<string>;
  reviewKyc(submissionId: string, approve: boolean, reason?: string): Promise<void>;
  suspend(landlordId: string, reason: string): Promise<void>;
  resume(landlordId: string, mpesaRef: string, amount: number): Promise<void>;
  sendReminder(landlordId: string): Promise<void>;
  payments(): Promise<AdminPayment[]>;
  payouts(): Promise<AdminPayout[]>;
  payoutDestinations(): Promise<AdminPayoutDestination[]>;
  markPayoutPaid(id: string, ref: string): Promise<void>;
  retryPayout(id: string): Promise<void>;
  failPayout(id: string, reason: string): Promise<void>;
  platformSettings(): Promise<Record<string, string>>;
  setPlatformSetting(key: string, value: string): Promise<void>;
  marketplaceSettlements(): Promise<MarketplaceSettlement[]>;
  settleMarketplaceBooking(id: string, action: "pay_marketer" | "refund_client", ref: string): Promise<void>;
  supportRequests(): Promise<SupportRequest[]>;
  supportMessages(id: string): Promise<SupportMessage[]>;
  replyToSupportRequest(id: string, response: string): Promise<void>;
  updateSupportRequest(id: string, status: SupportRequest["status"]): Promise<void>;
  createTelegramLink(): Promise<TelegramLinkCode>;
  revokeTelegramLink(): Promise<boolean>;
  sendManagementNotice(landlordId: string | null, title: string, body: string): Promise<number>;
}

/** Everything the screens can ask of the server. The mock and the real Supabase version both fit this. */
export interface Api {
  getSession(): Promise<Session | null>;
  signInWithPassword(email: string, password: string): Promise<Session>;
  signInWithGoogle(): Promise<void>;
  signUpLandlord(input: SignUpInput): Promise<void>;
  signUpMarketplace(input: SignUpInput, role: "marketer" | "client" | "ambassador"): Promise<void>;
  verifyEmailCode(email: string, code: string): Promise<Session | null>;
  resendEmailCode(email: string): Promise<void>;
  syncEmailVerified(): Promise<void>;
  /** Emails a 6-digit reset code (and link). The answer is the same whether or not the address has an account. */
  requestPasswordReset(email: string, captchaToken?: string): Promise<void>;
  /** Checks the emailed code. On success the person holds a short recovery session, good for setting a new password. */
  verifyPasswordResetCode(email: string, code: string): Promise<void>;
  /** Sets the new password, signs every other device out and returns the signed-in session. */
  setNewPassword(password: string): Promise<Session | null>;
  /** Calls back when the person arrives from the link in the reset email instead of typing the code. Returns a stop function. */
  watchPasswordRecovery(onRecovery: () => void): () => void;
  setMyPhone(phone: string): Promise<void>;
  sendPhoneCode(): Promise<{ expiresAt: string }>;
  verifyPhoneCode(code: string): Promise<boolean>;
  kycStatus(): Promise<KycStatus>;
  submitKyc(input: KycInput): Promise<void>;
  signOut(): Promise<void>;
  mfaBegin(): Promise<MfaChallenge>;
  mfaVerify(factorId: string, code: string): Promise<void>;
  admin: AdminApi;
  chat: ChatApi;
  support: {
    submit(message: string): Promise<void>;
    reply(id: string, message: string): Promise<void>;
    messages(id: string): Promise<SupportMessage[]>;
    mine(): Promise<Pick<SupportRequest, "id" | "message" | "adminResponse" | "adminRespondedAt" | "status" | "createdAt">[]>;
  };
  marketplace: MarketplaceApi;
  devSignIn?(role: Role): Promise<Session>;
  listListings(filters: ListingFilters): Promise<PublicListing[]>;
  landlord: LandlordApi;
  ambassador: AmbassadorApi;
  tenant: TenantApi;
  site: SiteApi;
  account: AccountApi;
}

// ---------------- landlord, tenant and public data ----------------
export type PaymentMode = "platform" | "own" | "bank_paybill";
export interface Place { counties: { id: number; name: string }[]; towns: { id: number; countyId: number; name: string }[] }
export interface HouseInput { title: string; countyId: number; townId: number; type: HouseType; rent: number; deposit: number; total: number; vacant: number; amenities: string[]; rules: string; electricityNote: string }
export interface HouseForEdit { input: HouseInput; photos: { path: string; url: string }[] }
export interface TenancyRow {
  id: string; houseId: string; houseTitle: string; unit: string; name: string; phone: string; emergencyName: string; emergencyPhone: string; emergencyRelationship: string;
  rent: number; deposit: number; dueDay: number; status: "active" | "notice" | "ended"; code: string; joined: boolean; startedOn: string;
  agreementSignedOn: string | null; agreementPath: string | null;
  electricityEnabled: boolean; kplcPaybill: string | null; meterNumber: string | null; balance: number;
}
export interface TenantInput {
  houseId: string; unit: string; name: string; phone: string; emergencyName: string; emergencyPhone: string; emergencyRelationship: string;
  rent: number; deposit: number; dueDay: number; electricityEnabled?: boolean; kplcPaybill?: string | null; meterNumber?: string | null;
}
export interface TenancyPatch { agreementSignedOn?: string | null; electricityEnabled?: boolean; kplcPaybill?: string | null; meterNumber?: string | null }
export interface InviteResult { link: string; expiresAt: string }
export interface VisitItem {
  id: string; visitorName: string; visitorPhone: string; houseTitle: string; preferredDate: string; timeWindow: string;
  scheduledDate: string | null; scheduledWindow: string | null; status: VisitStatus; reschedules: number; createdAt: string;
}
export interface VisitPatch { status?: VisitStatus; scheduledDate?: string; scheduledWindow?: string }
export interface LedgerRow { id: string; tenancyId: string; tenantName: string; unit: string; kind: "rent_payment" | "deposit_payment" | "reversal"; bucket: "rent" | "deposit"; amount: number; method: string; ref: string; receipt: string; at: string; reversed: boolean; /** Paystack's fee for this payment in KES (deducted from the landlord's payout, never charged to the tenant). */ fee?: number | null }
export interface HeldPayment { id: string; amount: number; billRef: string | null; reason: string; at: string; ref: string }
export interface PayoutRow { id: string; amount: number; status: string; destination: string; at: string; paidAt: string | null; ref: string | null; rail: string | null; needsReview: boolean; failureReason: string | null; bankName: string | null; /** Rent collected before fees. */ gross: number | null; collectionFee: number; transferFee: number }
export interface ManualRentPaymentClaim {
  id: string; tenancyId: string; tenantName: string; unit: string; amount: number; transactionMessage: string;
  status: "pending" | "received" | "rejected"; submittedAt: string;
}
export interface AccountingEntry { tenancyId: string; kind: LedgerRow["kind"]; bucket: LedgerRow["bucket"]; amount: number; at: string }
export interface PaymentsOverview { ledger: LedgerRow[]; monthlyLedger: AccountingEntry[]; held: HeldPayment[]; payouts: PayoutRow[]; manualClaims: ManualRentPaymentClaim[]; destination: { kind: PayoutKind; destination: string; accountRef: string | null; verified: boolean; bankCode: string | null; bankName: string | null; accountName: string | null } | null; mode: PaymentMode; owed: number }
export interface PayoutSummary { available: number; requested: number; paidOut: number; minimum: number; opensAt: string | null }
export interface PaymentAccount {
  mode: PaymentMode; shortcode: string | null; status: "not_connected" | "verifying" | "connected" | "failed"; failureReason: string | null;
}
export interface BankOption { id: number; name: string; paybill: string }
/** A Kenyan bank Paystack can pay. The code always comes from Paystack's own list. */
export interface PaystackBank { code: string; name: string }
export interface PayoutDestinationInput { kind: PayoutKind; destination: string; accountRef: string | null; bankCode?: string | null; bankName?: string | null; accountName?: string | null }
export type PaystackCheckout = { state: "open"; checkoutUrl: string; reference: string } | { state: "paid" | "held" }
export interface PaystackCheck { state: "paid" | "pending" | "failed" | "expired" | "held" | "unknown"; kind: "tenant" | "platform"; purpose?: string }
export type ManualMethodKind = "bank_paybill" | "safaricom_paybill";
export interface ManualPaymentMethod { kind: ManualMethodKind; bankId: number | null; bankName: string | null; paybill: string; accountNumber: string; accountName: string; displayName: string | null }
export interface ManualPaymentInput { kind: ManualMethodKind; bankId: number | null; paybill: string | null; accountNumber: string; accountName: string; displayName: string | null }
export interface ManualPaymentSetup { banks: BankOption[]; method: ManualPaymentMethod | null }
export interface LandlordBankAccount { bankId: number; accountNumber: string | null; accountName: string | null; verified: boolean; testPaymentReceipt: string | null; verifiedAt: string | null }
export interface BankTestPayment {
  status: "pending" | "succeeded" | "failed"; mpesaReceipt: string | null; bankId: number;
  accountNumber: string; paybill: string; failureReason: string | null; createdAt: string;
}
export interface BankPaymentSetup {
  banks: BankOption[]; account: LandlordBankAccount | null; latestTest: BankTestPayment | null;
  phone: string | null; phoneVerified: boolean;
}
export interface DarajaInput { shortcode: string; consumerKey: string; consumerSecret: string; passkey: string }
export interface SubscriptionQuote { kind: "renewal" | "upgrade"; plan: PlanCode; amount: number; extraUnits: number }
export interface SubscriptionInfo { state: LandlordState; units: number; price: number; plan: PlanCode; pendingPlan: PlanCode | null; isTrial: boolean; quote: SubscriptionQuote; periodEnd: string | null; daysLeft: number | null; payments: { id: string; amount: number; ref: string; at: string }[]; lastAttempt: { status: string; at: string } | null }
export type ChatTopic = "maintenance" | "complaint" | "notice" | "general";
/** One conversation per tenancy: the landlord on one side, the tenant on the other. */
export interface ChatThread { tenancyId: string; houseId: string; houseTitle: string; unit: string; tenantName: string; lastBody: string | null; lastTopic: ChatTopic | null; lastAt: string | null; lastMine: boolean; unread: number }
export interface ChatMessage { id: number; mine: boolean; topic: ChatTopic; body: string; at: string; broadcast: boolean; read: boolean }
export interface ChatApi {
  threads(topic?: ChatTopic): Promise<ChatThread[]>;
  messages(tenancyId: string, topic?: ChatTopic): Promise<ChatMessage[]>;
  send(tenancyId: string, topic: ChatTopic, body: string): Promise<void>;
  /** Landlord only: sends one maintenance update to every running tenancy of a property. */
  postMaintenance(houseId: string, body: string): Promise<number>;
  /** Landlord only: one notice into every running tenancy of a property. Returns how many tenants got it. */
  postNotice(houseId: string, body: string): Promise<number>;
  markRead(tenancyId: string, topic?: ChatTopic): Promise<void>;
}
export interface ComplaintMsg { id: number; mine: boolean; body: string; at: string }
export interface ComplaintItem { id: string; tenancyId: string; title: string; category: string; status: "open" | "in_progress" | "resolved"; priority: string; at: string; tenantName: string; unit: string; houseTitle: string; messages: ComplaintMsg[] }
export interface NoticeItem { id: string; title: string; body: string; at: string; houseId: string | null }
export interface ManagementNotice { id: string; title: string; body: string; at: string; readAt: string | null }
export type PurchasePurpose = "subscription";

/** What a tenant can choose on the Paystack page. Daraja is always an M-Pesa prompt and manual is always a pasted message, so neither has a choice. */
export type RentChannel = "card" | "mobile_money";
export type DisconnectKind = "daraja" | "paystack" | "manual";

export interface AccountProfile { fullName: string; businessName: string | null; email: string; phone: string | null; phoneVerified: boolean }
export interface AccountProfileInput { fullName: string; businessName: string; phone: string }
export interface AccountActivity { at: string; action: "password_changed" | "profile_updated" | "account_deletion_requested" }
export interface AccountSecurity {
  email: string; emailConfirmed: boolean;
  /** "google" accounts have no password here; the sign-in belongs to Google. */
  signInMethod: "password" | "google";
  canChangePassword: boolean;
  device: { label: string; signedInAt: string | null };
  activity: AccountActivity[];
}
export type AccountDeletion = { state: "deleted" } | { state: "requested" } | { state: "blocked"; reasons: string[] };
export interface AccountApi {
  profile(): Promise<AccountProfile>;
  updateProfile(input: AccountProfileInput): Promise<void>;
  security(): Promise<AccountSecurity>;
  /** Checks the current password again, sets the new one and signs every other device out. Refused for sign-ins that belong to Google. */
  changePassword(current: string, next: string): Promise<void>;
  deleteAccount(input: { confirm: string; password?: string }): Promise<AccountDeletion>;
}

export interface LandlordApi {
  summary(): Promise<LandlordSummary>;
  houses(): Promise<LandlordHouse[]>;
  setVacantUnits(houseId: string, vacant: number): Promise<LandlordHouse>;
  places(): Promise<Place>;
  postHouse(input: HouseInput, photos: File[]): Promise<void>;
  houseForEdit(houseId: string): Promise<HouseForEdit>;
  updateHouse(houseId: string, input: HouseInput, photos: File[]): Promise<void>;
  visits(): Promise<VisitItem[]>;
  dashboardLedger(): Promise<LedgerRow[]>;
  updateVisit(visitId: string, patch: VisitPatch): Promise<void>;
  reschedule(visitId: string, date: string, window: string): Promise<void>;
  tenants(): Promise<TenancyRow[]>;
  tenantLedger(tenancyId: string): Promise<LedgerRow[]>;
  addTenant(input: TenantInput): Promise<void>;
  endTenancy(id: string): Promise<void>;
  terminateTenantAccount(id: string): Promise<void>;
  updateTenancy(id: string, patch: TenancyPatch): Promise<void>;
  uploadAgreement(id: string, file: File): Promise<void>;
  fileUrl(bucket: "agreements", path: string): Promise<string>;
  inviteTenant(tenancyId: string): Promise<InviteResult>;
  payments(): Promise<PaymentsOverview>;
  reviewManualRentPayment(claimId: string, received: boolean): Promise<void>;
  resolveHeld(heldId: string, tenancyId: string): Promise<void>;
  savePayoutDestination(input: PayoutDestinationInput): Promise<void>;
  payoutBanks(): Promise<PaystackBank[]>;
  manualPaymentSetup(): Promise<ManualPaymentSetup>;
  saveManualPaymentMethod(input: ManualPaymentInput): Promise<void>;
  payoutSummary(): Promise<PayoutSummary>;
  paymentAccount(): Promise<PaymentAccount>;
  bankPaymentSetup(): Promise<BankPaymentSetup>;
  saveManualBankAccount(bankId: number, accountNumber: string, accountName: string): Promise<void>;
  saveBankPaymentAccount(bankId: number, accountNumber: string | null): Promise<"saved" | "reenter_account_number">;
  removeBankPaymentAccount(): Promise<void>;
  startBankPaymentTest(): Promise<{ message: string; amount: number }>;
  confirmBankPaymentTest(): Promise<void>;
  connectDaraja(input: DarajaInput): Promise<{ status: "connected" | "failed"; reason?: string }>;
  /** Removes one method's saved details. Money already collected is untouched; anything in flight blocks it. */
  disconnectPaymentMethod(kind: DisconnectKind): Promise<void>;
  setPaymentMode(mode: PaymentMode): Promise<void>;
  reminderTriggers(): Promise<string[]>;
  saveReminderTriggers(triggers: string[]): Promise<void>;
  notifyTenantRentReminder(tenancyId: string): Promise<boolean>;
  subscription(): Promise<SubscriptionInfo>;
  choosePlan(plan: PlanCode): Promise<void>;
  pay(purpose: PurchasePurpose, amount: number): Promise<{ message: string }>;
  complaints(): Promise<ComplaintItem[]>;
  replyComplaint(id: string, body: string): Promise<void>;
  updateComplaint(id: string, patch: { status?: ComplaintItem["status"]; priority?: string }): Promise<void>;
  postNotice(title: string, body: string, houseId: string | null): Promise<void>;
  notices(): Promise<NoticeItem[]>;
  managementNotices(): Promise<ManagementNotice[]>;
  markManagementNoticeRead(id: string): Promise<void>;
}

export interface TenantHome {
  tenancy: { id: string; houseTitle: string; unit: string; rent: number; dueDay: number; code: string; agreementPath: string | null; agreementSignedOn: string | null;
             electricityEnabled: boolean; kplcPaybill: string | null; meterNumber: string | null; emergencyName: string; emergencyPhone: string; emergencyRelationship: string };
  paymentMode: PaymentMode | "unavailable";
  manualPayment: ManualPaymentMethod | null;
  platformPaybill: string | null;
  manualClaims: { id: string; amount: number; transactionMessage: string; status: "pending" | "received" | "rejected"; submittedAt: string }[];
  balance: number; charged: number; paid: number;
  history: { id: string; amount: number; kind: string; receipt: string; at: string }[];
  lastAttempt: { id: string; status: string; at: string } | null;
}
export interface TenantApi {
  home(): Promise<TenantHome | null>;
  /** Landlord's own Daraja: an M-Pesa prompt straight to the landlord's Paybill. */
  pay(amount: number): Promise<{ message: string; amount: number }>;
  /** Paystack checkout (M-Pesa or card). The browser is then sent to checkoutUrl. */
  payByPaystack(amount: number, channel?: RentChannel): Promise<PaystackCheckout>;
  checkPaystackPayment(reference: string): Promise<PaystackCheck>;
  submitManualRentPayment(amount: number, transactionMessage: string): Promise<void>;
  complaints(): Promise<ComplaintItem[]>;
  newComplaint(tenancyId: string, category: string, title: string, body: string): Promise<void>;
  replyComplaint(id: string, body: string): Promise<void>;
  notices(): Promise<NoticeItem[]>;
  updateEmergency(name: string, phone: string, relationship: string): Promise<void>;
  agreementUrl(path: string): Promise<string>;
}

export interface HouseDetail extends PublicListing { rules: string | null; electricityNote: string | null; photos: string[] }
export interface InviteInfo { kind: "tenant"; landlordName: string | null; inviteeName: string | null; houseTitle: string; unit: string | null; phoneHint: string }
export interface VisitRequestInput { houseId: string; name: string; phone: string; date: string; window: string }
export interface SiteApi {
  house(id: string): Promise<HouseDetail | null>;
  requestVisit(input: VisitRequestInput): Promise<void>;
  inviteInfo(token: string): Promise<InviteInfo>;
  acceptInvite(token: string, email: string, password: string): Promise<void>;
  acceptInviteForCurrentUser(token: string): Promise<void>;
}

export interface MarketplaceListing {
  id: string; title: string; description: string; county: string; town: string;
  type: HouseType; rent: number; viewingFee: number; marketerName: string;
}
export interface MarketplaceListingInput {
  id: string | null; title: string; description: string; countyId: number; townId: number;
  type: HouseType; rent: number; viewingFee: number; active: boolean;
}
export interface MarketplaceBooking {
  id: string; listingId: string; listingTitle: string; county: string; town: string; marketerName: string;
  clientName: string; phone: string; date: string; timeWindow: string; amount: number;
  status: "awaiting_payment" | "paid" | "viewed" | "refunded" | "paid_out";
  paymentStatus?: string; paymentReceipt: string | null; submittedAt: string;
}
export interface MarketplaceMarketerDashboard {
  active: boolean; activatedAt: string | null; activationStatus: string | null;
  listings: MarketplaceListingInput[]; bookings: MarketplaceBooking[];
}
export interface MarketplaceSettlement {
  id: string; date: string; timeWindow: string; amount: number; status: "paid" | "viewed";
  bookingPhone: string; clientName: string; marketerName: string; marketerPhone: string;
  marketerAmount: number; platformFee: number;
}
export interface MarketplaceApi {
  publicListings(county?: string): Promise<MarketplaceListing[]>;
  publicListing(id: string): Promise<MarketplaceListing | null>;
  marketerDashboard(): Promise<MarketplaceMarketerDashboard>;
  saveListing(input: MarketplaceListingInput): Promise<void>;
  payActivation(): Promise<{ message: string; amount: number }>;
  clientBookings(): Promise<MarketplaceBooking[]>;
  createBooking(listingId: string, date: string, timeWindow: string): Promise<string>;
  payViewingFee(bookingId: string, amount: number): Promise<{ message: string; amount: number }>;
  confirmViewing(bookingId: string): Promise<void>;
  settlements(): Promise<MarketplaceSettlement[]>;
  settleBooking(bookingId: string, action: "pay_marketer" | "refund_client", reference: string): Promise<void>;
}

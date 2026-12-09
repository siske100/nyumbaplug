import { ApiError } from "@/lib/queryClient";
import type {
  AccountApi, AmbassadorApi, ChatApi, ChatMessage, ChatTopic, AmbassadorCommission, AmbassadorReferral, AmbassadorStatement, AmbassadorSummary, ComplaintItem, LandlordApi,
  LandlordHouse, LedgerRow, ManagementNotice, NoticeItem, Session, SubscriptionInfo, TenancyRow, VisitItem,
} from "./types";
import { PLANS, planPrice, planFits, planByCode, TRIAL_DAYS, type PlanCode } from "@rh/shared";

/**
 * The landlord demo. It runs entirely in the browser with made-up people and houses. It never calls the server,
 * stores nothing, sends nothing, and the "payment" is pretend. Close the tab and it is gone.
 */
const KEY = "rh-demo";
const ROLE_KEY = "rh-demo-role";
export const isDemo = () => { try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; } };
export type DemoRole = "landlord" | "ambassador";
export const demoRole = (): DemoRole => {
  try { return sessionStorage.getItem(ROLE_KEY) === "ambassador" ? "ambassador" : "landlord"; } catch { return "landlord"; }
};
export const demoSessionFor = (role: DemoRole): Session => role === "ambassador"
  ? { userId: "demo-ambassador", role, name: "Demo Local Ambassador", email: "ambassador.demo@example.com", phone: "0712 000 001", phoneVerified: true, mfa: "ok" }
  : demoSession;
export const startDemo = (role: DemoRole = "landlord") => {
  reset();
  try { sessionStorage.setItem(KEY, "1"); sessionStorage.setItem(ROLE_KEY, role); } catch { /* demo simply will not start */ }
};
export const endDemo = () => { try { sessionStorage.removeItem(KEY); sessionStorage.removeItem(ROLE_KEY); } catch { /* nothing to clear */ } };

export const demoSession: Session = {
  userId: "demo-landlord", role: "landlord", name: "Demo Landlord", email: "demo@example.com", phone: "0712 000 000", phoneVerified: true, landlordState: "active",
};

const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
const iso = (offsetDays: number) => { const d = new Date(); d.setDate(d.getDate() + offsetDays); return d.toISOString(); };
const wait = (ms = 220) => new Promise((r) => setTimeout(r, ms));
const notInDemo = () => { throw new ApiError(400, "This part is not available in the demo. Create a free account to try it."); };

let houses: LandlordHouse[] = [];
let tenants: TenancyRow[] = [];
let ledger: LedgerRow[] = [];
let visits: VisitItem[] = [];
let complaints: ComplaintItem[] = [];
let chat: (ChatMessage & { tenancyId: string })[] = [];
let notices: NoticeItem[] = [];
let managementNotices: ManagementNotice[] = [];
let triggers: string[] = ["2d", "due"];
let plan: PlanCode = "pro";
let paid = false;
let periodEnd = day(TRIAL_DAYS - 5);
let payments: SubscriptionInfo["payments"] = [];
let ambassadorSummary: AmbassadorSummary;

function resetAmbassador() {
  ambassadorSummary = {
    status: "active", code: "DEMO-KE-24", area: "Kilimani, Nairobi", payoutPhone: "0712 000 001",
    payoutHoldUntil: null, submitted: true, reviewNote: null, suspendedReason: null, activeClients: 24,
    rateBp: 700, nextTierAt: 50, nextTierRateBp: 800,
    funnel: { signedUp: 32, settingUp: 3, verified: 2, trial: 3, paying: 24, lapsed: 2 },
    accruedKes: 18_400, preparedKes: 5_200, paidKes: 42_750, thisMonthKes: 6_800,
  };
}
resetAmbassador();

function reset() {
  houses = [
    { id: "d-h1", title: "Kileleshwa Apartments, Block A", county: "Nairobi", town: "Kileleshwa", type: "2 Bedroom", rent: 28000, deposit: 28000, vacant: 3, total: 12, amenities: ["Water", "Parking", "Security"], photoCount: 0, verifiedLandlord: true },
    { id: "d-h2", title: "Ruiru Bedsitters", county: "Kiambu", town: "Ruiru", type: "Bedsitter", rent: 7500, deposit: 7500, vacant: 2, total: 10, amenities: ["Water", "Security"], photoCount: 0, verifiedLandlord: true },
    { id: "d-h3", title: "Karen Maisonettes", county: "Nairobi", town: "Karen", type: "3 Bedroom", rent: 65000, deposit: 65000, vacant: 1, total: 4, amenities: ["Water", "Parking", "Garden"], photoCount: 0, verifiedLandlord: true },
  ] as LandlordHouse[];
  const t = (i: number, houseId: string, houseTitle: string, unit: string, name: string, phone: string, rent: number, balance: number, due: number, joined = true): TenancyRow => ({
    id: `d-t${i}`, houseId, houseTitle, unit, name, phone, emergencyName: "Family contact", emergencyPhone: "0700 000 000", emergencyRelationship: "Sibling",
    rent, deposit: rent, dueDay: due, status: "active", code: `DEMO${100 + i}`, joined, startedOn: day(-200 + i * 7), agreementSignedOn: day(-198 + i * 7), agreementPath: null,
    electricityEnabled: false, kplcPaybill: null, meterNumber: null, balance,
  });
  tenants = [
    t(1, "d-h1", "Kileleshwa Apartments, Block A", "A1", "Wanjiku Kamau", "0711 111 111", 28000, 0, 5),
    t(2, "d-h1", "Kileleshwa Apartments, Block A", "A2", "Otieno Odhiambo", "0722 222 222", 28000, 28000, 5),
    t(3, "d-h1", "Kileleshwa Apartments, Block A", "B4", "Amina Hassan", "0733 333 333", 28000, 0, 5),
    t(4, "d-h2", "Ruiru Bedsitters", "3", "Peter Mwangi", "0744 444 444", 7500, 0, 1),
    t(5, "d-h2", "Ruiru Bedsitters", "7", "Grace Njeri", "0755 555 555", 7500, 7500, 1),
    t(6, "d-h3", "Karen Maisonettes", "M2", "Daniel Kiprop", "0766 666 666", 65000, 0, 10, false),
  ];
  ledger = tenants.filter((x) => x.balance === 0).map((x, i) => ({
    id: `d-l${i}`, tenancyId: x.id, tenantName: x.name, unit: x.unit, kind: "rent_payment" as const, bucket: "rent" as const, amount: x.rent, method: "mpesa", ref: `DEMO${i}X7K2`,
    receipt: `DEMO${i}X7K2`, at: iso(-(i + 1)), reversed: false, fee: null,
  }));
  visits = [
    { id: "d-v1", visitorName: "Brian Ochieng", visitorPhone: "0788 888 888", houseTitle: "Kileleshwa Apartments, Block A", preferredDate: day(2), timeWindow: "Morning", scheduledDate: null, scheduledWindow: null, status: "new", reschedules: 0, createdAt: iso(-1) },
    { id: "d-v2", visitorName: "Faith Akinyi", visitorPhone: "0799 999 999", houseTitle: "Ruiru Bedsitters", preferredDate: day(3), timeWindow: "Afternoon", scheduledDate: day(3), scheduledWindow: "Afternoon", status: "scheduled", reschedules: 0, createdAt: iso(-2) },
  ];
  complaints = [
    { id: "d-c1", tenancyId: "d-t2", title: "Leaking tap in the kitchen", category: "plumbing", status: "open", priority: "normal", at: iso(-1), tenantName: "Otieno Odhiambo", unit: "A2", houseTitle: "Kileleshwa Apartments, Block A", messages: [{ id: 1, mine: false, body: "The kitchen tap has been dripping since Monday.", at: iso(-1) }] },
  ];
  notices = [{ id: "d-n1", title: "Water maintenance on Saturday", body: "Water will be off from 9am to 12 noon while we service the tank.", at: iso(-3), houseId: null }];
  chat = [
    { id: 1, tenancyId: "d-t2", mine: false, topic: "maintenance", body: "Hello, the kitchen tap is leaking and the floor gets wet.", at: iso(-1), broadcast: false, read: false },
    { id: 2, tenancyId: "d-t2", mine: true, topic: "maintenance", body: "Thanks for telling me. The plumber will come tomorrow morning.", at: iso(-1), broadcast: false, read: true },
    { id: 3, tenancyId: "d-t2", mine: true, topic: "notice", body: "Water will be off from 9am to 12 noon on Saturday while we service the tank.", at: iso(-3), broadcast: true, read: true },
  ];
  managementNotices = [{ id: "d-mn1", title: "Welcome to HousePlug", body: "This is where platform management updates will appear.", at: iso(-1), readAt: null }];
  triggers = ["2d", "due"]; plan = "pro"; paid = false; periodEnd = day(TRIAL_DAYS - 5); payments = [];
  resetAmbassador();
}
reset();

/** Chat in the demo: your own messages are kept for the session, and no tenant replies because there is nobody on the other end. */
async function postDemoMaintenance(houseId: string, body: string) {
  await wait();
  const targets = tenants.filter((t) => t.houseId === houseId && t.status !== "ended");
  chat = [...chat, ...targets.map((t, i) => ({ id: chat.length + 1 + i, tenancyId: t.id, mine: true, topic: "maintenance" as const, body, at: iso(0), broadcast: true, read: false }))];
  return targets.length;
}

export const demoChatApi: ChatApi = {
  async threads(topic) {
    await wait();
    return tenants.filter((t) => t.status !== "ended").map((t) => {
      const mine = chat.filter((m) => m.tenancyId === t.id && (!topic || m.topic === topic)); const last = mine[mine.length - 1];
      return { tenancyId: t.id, houseId: t.houseId, houseTitle: t.houseTitle, unit: t.unit, tenantName: t.name, lastBody: last?.body ?? null, lastTopic: last?.topic ?? null, lastAt: last?.at ?? null, lastMine: last?.mine ?? false, unread: mine.filter((m) => !m.mine && !m.read).length };
    }).sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
  },
  async messages(tenancyId, topic) { await wait(); return chat.filter((m) => m.tenancyId === tenancyId && (!topic || m.topic === topic)).map(({ tenancyId: _t, ...m }) => m); },
  async send(tenancyId, topic: ChatTopic, body) { await wait(); chat = [...chat, { id: chat.length + 1, tenancyId, mine: true, topic, body, at: iso(0), broadcast: false, read: false }]; },
  async postMaintenance(houseId, body) { return postDemoMaintenance(houseId, body); },
  async postNotice(houseId, body) { return postDemoMaintenance(houseId, body); },
  async markRead(tenancyId, topic) { await wait(); chat = chat.map((m) => (m.tenancyId === tenancyId && (!topic || m.topic === topic) && !m.mine ? { ...m, read: true } : m)); },
};

const units = () => houses.reduce((n, h) => n + h.total, 0);
const daysLeft = () => Math.ceil((new Date(periodEnd).getTime() - Date.now()) / 86_400_000);

function subscription(): SubscriptionInfo {
  const u = units();
  const amount = planPrice(plan, u);
  return {
    state: "active", units: u, price: amount, plan, pendingPlan: null, isTrial: !paid, quote: { kind: "renewal", plan, amount, extraUnits: Math.max(0, u - planByCode(plan).houseLimit) },
    periodEnd, daysLeft: daysLeft(), payments, lastAttempt: null,
  };
}

const impl: Partial<LandlordApi> = {
  async summary() {
    await wait();
    const owing = tenants.filter((x) => x.balance > 0);
    const total = tenants.reduce((n, x) => n + x.rent, 0);
    const collected = ledger.reduce((n, x) => n + x.amount, 0);
    return {
      rentToday: ledger.filter((x) => new Date(x.at).toDateString() === new Date().toDateString()).reduce((n, x) => n + x.amount, 0) || 28000,
      vacantUnits: houses.reduce((n, h) => n + h.vacant, 0), totalUnits: units(), collectedPercent: Math.round((collected / Math.max(1, total)) * 100), subscriptionDaysLeft: daysLeft(),
      next: [
        ...(owing.length ? [{ id: "owing", tone: "urgent" as const, title: `${owing.length} tenants owe rent`, detail: "Send a reminder from the Tenants page." }] : []),
        { id: "visit", tone: "info" as const, title: "A visitor wants to view a house", detail: "Open Visits to confirm a time." },
      ],
    };
  },
  async houses() { await wait(); return houses; },
  async setVacantUnits(houseId, vacant) {
    await wait(); const h = houses.find((x) => x.id === houseId); if (!h) throw new ApiError(404, "House not found");
    h.vacant = Math.max(0, Math.min(h.total, vacant)); return h;
  },
  async places() { await wait(); return { counties: [{ id: 1, name: "Nairobi" }, { id: 2, name: "Kiambu" }], towns: [{ id: 1, countyId: 1, name: "Kileleshwa" }, { id: 2, countyId: 2, name: "Ruiru" }] }; },
  async visits() { await wait(); return visits; },
  async updateVisit(id, patch) { await wait(); const v = visits.find((x) => x.id === id); if (v) Object.assign(v, patch); },
  async reschedule(id, date, window) { await wait(); const v = visits.find((x) => x.id === id); if (v) { v.scheduledDate = date; v.scheduledWindow = window; v.status = "rescheduled"; v.reschedules += 1; } },
  async dashboardLedger() { await wait(); return ledger; },
  async tenants() { await wait(); return tenants; },
  async tenantLedger(id) { await wait(); return ledger.filter((x) => x.tenancyId === id); },
  async notifyTenantRentReminder() { await wait(); return true; },
  async endTenancy(id) { await wait(); tenants = tenants.filter((x) => x.id !== id); },
  async updateTenancy(id, patch) { await wait(); const x = tenants.find((r) => r.id === id); if (x) Object.assign(x, patch); },
  async inviteTenant() { await wait(); return { link: `${location.origin}/invite/demo-not-real`, expiresAt: iso(7) }; },
  async payments() { await wait(); return { ledger, monthlyLedger: ledger.map(({ tenancyId, kind, bucket, amount, at }) => ({ tenancyId, kind, bucket, amount, at })), held: [], payouts: [], manualClaims: [], destination: null, mode: "own", owed: tenants.reduce((n, x) => n + x.balance, 0) }; },
  async payoutSummary() { await wait(); return { available: 0, requested: 0, paidOut: 0, minimum: 100, opensAt: null }; },
  async paymentAccount() { await wait(); return { mode: "own", shortcode: "522522", status: "connected", failureReason: null }; },
  async manualPaymentSetup() { await wait(); return { banks: [], method: { kind: "safaricom_paybill", bankId: null, bankName: null, paybill: "522522", accountNumber: "1332181783", accountName: "Demo Landlord", displayName: null } }; },
  async disconnectPaymentMethod() { await wait(); throw new ApiError(400, "The demo keeps its sample connections so you can look around."); },
  async setPaymentMode() { await wait(); },
  async payoutBanks() { await wait(); return []; },
  async reminderTriggers() { await wait(); return triggers; },
  async saveReminderTriggers(t) { await wait(); triggers = t; },
  async subscription() { await wait(); return subscription(); },
  async choosePlan(code) {
    await wait();
    if (!planFits(code, units())) throw new ApiError(400, `You have ${units()} houses, more than this plan allows.`);
    plan = code;
  },
  async pay() {
    await wait(700);
    const amount = planPrice(plan, units());
    payments = [{ id: `d-p${payments.length + 1}`, amount, ref: "DEMO-PRETEND", at: iso(0) }, ...payments];
    paid = true; periodEnd = day(30 + Math.max(0, daysLeft()));
    return { message: "Demo only: nothing was charged. In a real account you would get an M-Pesa prompt on your phone." };
  },
  async complaints() { await wait(); return complaints; },
  async replyComplaint(id, body) { await wait(); const c = complaints.find((x) => x.id === id); if (c) c.messages.push({ id: c.messages.length + 1, mine: true, body, at: iso(0) }); },
  async updateComplaint(id, patch) { await wait(); const c = complaints.find((x) => x.id === id); if (c) Object.assign(c, patch); },
  async notices() { await wait(); return notices; },
  async postNotice(title, body, houseId) { await wait(); notices = [{ id: `d-n${notices.length + 1}`, title, body, at: iso(0), houseId }, ...notices]; },
  async managementNotices() { await wait(); return managementNotices; },
  async markManagementNoticeRead(id) { await wait(); const notice = managementNotices.find((row) => row.id === id); if (notice) notice.readAt = iso(0); },
};

/** Anything the demo does not cover says so plainly, instead of failing or touching the real server. */
export const demoLandlordApi = new Proxy(impl as LandlordApi, {
  get: (target, key) => (key in target ? (target as unknown as Record<string | symbol, unknown>)[key] : async () => notInDemo()),
});

const demoReferrals: AmbassadorReferral[] = [
  { name: "A*** K***", plan: "pro", stage: "paying", since: day(-62) },
  { name: "B*** O***", plan: "pro", stage: "paying", since: day(-49) },
  { name: "C*** M***", plan: "pro", stage: "trial", since: day(-14) },
  { name: "D*** N***", plan: "pro", stage: "setting_up", since: day(-5) },
];
const demoStatements: AmbassadorStatement[] = [
  { id: "demo-statement-1", month: "2026-11", amount: 5_200, entries: 8, status: "paid", ref: "DEMO-PAYOUT-01", paidAt: day(-4) },
  { id: "demo-statement-2", month: "2026-10", amount: 4_850, entries: 7, status: "paid", ref: "DEMO-PAYOUT-02", paidAt: day(-34) },
];
const demoCommissions: AmbassadorCommission[] = [
  { month: "2026-12", name: "A*** K***", base: 1_299, rateBp: 700, amount: 90.93, status: "accrued" },
  { month: "2026-12", name: "B*** O***", base: 1_299, rateBp: 700, amount: 90.93, status: "accrued" },
  { month: "2026-11", name: "C*** M***", base: 1_299, rateBp: 600, amount: 77.94, status: "paid" },
];
/** Settings in the demo: looks real, changes nothing, and says so when someone tries to save. */
export const demoAccountApi: AccountApi = {
  async profile() { await wait(); return { fullName: "Demo Landlord", businessName: "Demo Properties", email: "demo@example.com", phone: "0712000000", phoneVerified: true }; },
  async updateProfile() { await wait(); throw new ApiError(400, "Changes are not saved in the demo. Create a free account to keep your details."); },
  async security() {
    await wait();
    return { email: "demo@example.com", emailConfirmed: true, signInMethod: "password", canChangePassword: true, device: { label: "This browser", signedInAt: new Date().toISOString() }, activity: [] };
  },
  async changePassword() { await wait(); throw new ApiError(400, "The demo has no real password to change."); },
  async deleteAccount() { await wait(); throw new ApiError(400, "The demo account cannot be deleted. Close the tab and it is gone."); },
};

export const demoAmbassadorApi: AmbassadorApi = {
  async summary() { await wait(); return { ...ambassadorSummary, funnel: { ...ambassadorSummary.funnel } }; },
  async referrals() { await wait(); return demoReferrals.map((row) => ({ ...row })); },
  async statements() { await wait(); return demoStatements.map((row) => ({ ...row })); },
  async commissions() { await wait(); return demoCommissions.map((row) => ({ ...row })); },
  async apply() { await wait(); throw new ApiError(400, "Applications are disabled in this sample demo."); },
  async setPayoutPhone(phone) {
    await wait();
    ambassadorSummary = { ...ambassadorSummary, payoutPhone: phone };
  },
};
export const DEMO_PLAN_LIST = PLANS;

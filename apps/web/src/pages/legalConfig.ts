export const EFFECTIVE_DATE = "1 December 2026";
export const POLICY_VERSION = "1.0";
export const ODPC_REGISTRATION: string | null = null;

export const RETENTION: { record: string; period: string | null; why: string }[] = [
  { record: "Account and profile information", period: null, why: "Account access, service delivery and security." },
  { record: "Listings and photos", period: null, why: "To operate listings and resolve related issues." },
  { record: "Viewings, tenancy and communication records", period: null, why: "Service delivery, follow-up and dispute resolution." },
  { record: "Identity and KRA documents", period: null, why: "Landlord verification, legal compliance and fraud prevention." },
  { record: "Payment, subscription, payout and audit records", period: null, why: "Accounting, legal compliance, fraud prevention and dispute resolution." },
  { record: "Backups and provider records", period: null, why: "Provider retention cycles and service recovery." },
];

import { Link } from "react-router-dom";
import { OPERATOR } from "./aboutConfig";
import { ODPC_REGISTRATION, RETENTION } from "./legalConfig";
import { LegalDoc, Mail, legalLink, type LegalSection } from "./legalShared";

// LEGAL REVIEW: have a Kenyan lawyer confirm this text against the live service before relying on it, especially the sections on
// payments and payouts, international transfers, retention and breach notification (Data Protection Act, 2019).
// DESIGN RULE: this document names the parties whose own terms apply to a person's data (Google, Paystack, WhatsApp) and describes
// infrastructure only by category. Say what happens to people's data; do not publish how the system is built.

const summary = [
  "We collect only what we need to run listings, tenancies, rent records and payments.",
  "We never ask for or store your M-Pesa PIN or full card details, and we never sell your personal information.",
  "What you can see depends on your role. Private documents are kept in private storage.",
  "Payments are processed by licensed payment providers. We record the result, not your card or PIN.",
  "You can ask to see, correct, export or delete your information, and complain to the Data Protection Commissioner.",
  "If your information is ever put at risk, we will act quickly and tell you and the regulator as the law requires.",
];

const sections: LegalSection[] = [
  {
    id: "who-we-are",
    title: "Who we are and what this covers",
    body: <>
      <p>{OPERATOR} operates HousePlug Kenya and is the data controller for the personal information described here. This policy covers the public website and service accounts. It applies when you browse, sign up, request a viewing, pay rent, receive a payout or contact us.</p>
      {ODPC_REGISTRATION && <p>Registered with the Office of the Data Protection Commissioner: {ODPC_REGISTRATION}.</p>}
      <p>Privacy contact: <Mail />. Write “Privacy request” in the subject line.</p>
    </>,
  },
  {
    id: "what-we-collect",
    title: "Information we collect",
    body: <>
      <p>We collect what you give us, what is created when you use the service, and limited information from providers you choose to use.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>Account and identity:</strong> name, email address, phone number, role, account status, verification status, and sign-in details. If you choose Google sign-in, Google gives us an account identifier, your name and your email address. We request nothing else from your Google account.</li>
        <li><strong>Landlord and property:</strong> landlord profile, identity and KRA information and documents submitted for review, property title, location, house type, rent, deposit, unit counts, amenities, rules and listing photos.</li>
        <li><strong>Tenants and tenancies:</strong> names, phone numbers, unit, rent and deposit terms, due dates, balances and invitation status.</li>
        <li><strong>Viewings and communications:</strong> a prospective tenant's name, phone number, chosen property and preferred time; messages, notices, complaints and notification status.</li>
        <li><strong>Payments and payouts:</strong> payment amounts, references, time, the method used (M-Pesa or card), whether the payment succeeded, and the fees charged by the payment provider. For landlords: the payout destination you choose (an M-Pesa number, Paybill, Till or bank account with the account holder's name), payout amounts, fees and status, and subscription purchases.</li>
        <li><strong>Notifications:</strong> reminder content and read status, and, if you turn on phone notifications, the device address your browser provides for delivering them.</li>
        <li><strong>Support:</strong> the issues you report and their status.</li>
        <li><strong>Security and technical records:</strong> sign-in sessions, security and audit events, timestamps, and limited network information used to prevent abuse.</li>
      </ul>
      <p><strong>What we do not collect:</strong> your M-Pesa PIN, your card number, expiry date or security code, or your bank login. Card and M-Pesa details are entered on the payment provider's own page or your phone, not ours. We do not use advertising trackers or build advertising profiles.</p>
    </>,
  },
  {
    id: "how-we-use",
    title: "How and why we use it",
    body: <>
      <ul className="list-disc space-y-1 pl-5">
        <li>To create and secure accounts, confirm who you are and give you the right access.</li>
        <li>To review landlord eligibility, publish listings and arrange viewings.</li>
        <li>To manage tenancies, invitations, notices, complaints, documents and rent records.</li>
        <li>To take and record rent payments, pay landlords, apply fees, and answer payment questions.</li>
        <li>To provide in-app reminders and optional phone notifications about account activity.</li>
        <li>To prevent fraud, duplicate or unauthorised payments, and misuse, and to investigate incidents.</li>
        <li>To meet legal, tax and accounting duties, and to respond to lawful requests.</li>
      </ul>
      <p><strong>Our legal bases</strong> are: providing the service you asked for, meeting legal obligations, our legitimate interests in security and fraud prevention, and your consent where we ask for it. You can withdraw consent for future processing at any time.</p>
      <p><strong>Google user data.</strong> We use your Google name and email only for Google sign-in, to identify your account and to keep it secure. We do not use it for advertising, credit decisions, or to train artificial-intelligence or machine-learning models, and we do not share it except to provide or secure the service, comply with law, or at your request.</p>
      <p>We do not sell personal information.</p>
    </>,
  },
  {
    id: "who-sees-what",
    title: "Who can see your information",
    body: <>
      <p><strong>Public listings.</strong> Vacant listings are public and show property details, prices, amenities and photos. They are designed not to show a landlord's phone number, email address or exact location. A viewing request shares the details you enter with the landlord concerned.</p>
      <p><strong>Role-based access.</strong> Private information is visible only to people who need it for their role. Landlords see their own properties, tenants and payments. Tenants see their own tenancy. Other account roles see only the information needed for their role. Identity and KRA documents are kept in private storage and are available only to the landlord who submitted them and to authorised reviewers.</p>
      <p><strong>Our staff.</strong> Administrative access is limited to authorised people who need it for verification, support, security, payment reconciliation and compliance. Administrator accounts require additional verification.</p>
    </>,
  },
  {
    id: "sharing",
    title: "Who we share information with",
    body: <>
      <p>We share personal information only with providers that help us run the service, and only what each needs. They act on our instructions or under their own legal duties.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>Google</strong> authenticates you if you choose Google sign-in, under Google's own privacy terms.</li>
        <li><strong>Paystack</strong>, a licensed payment provider, processes card and M-Pesa payments and sends landlord payouts. It receives the details needed to take a payment or make a payout, such as the amount, your email address, your phone number where needed, and a landlord's payout destination and account name, and applies its own privacy terms to what it holds.</li>
        <li><strong>Safaricom (M-Pesa)</strong> may process mobile-money transactions where required by the payment provider's M-Pesa payment flow.</li>
        <li><strong>WhatsApp</strong> receives the message and recipient details when a landlord chooses to send a reminder through WhatsApp. HousePlug opens the chat but does not send the message automatically.</li>
        <li><strong>Infrastructure providers</strong> that host our systems and storage or deliver optional browser notifications. We describe them by function to protect the security of the service; their names are available to you on request at the privacy contact.</li>
        <li><strong>Landlords and tenants</strong> see each other's information only as needed for the tenancy, for example a tenant's payment record.</li>
        <li><strong>Authorities and advisers</strong> where the law requires, to protect rights, safety and the security of the service, or in a business transfer, with equivalent protection for your information.</li>
      </ul>
    </>,
  },
  {
    id: "payments-payouts",
    title: "Payments and payouts",
    body: <>
      <p>Rent paid through HousePlug is processed by Paystack. Tenants can pay by M-Pesa or bank card using the rent payment flow shown in their account. The platform Paybill is used for platform purchases, not rent.</p>
      <p>We confirm each payment with the payment provider before it is recorded. We keep the payment record, the payout record and the fees so that landlords and tenants can both see exactly what happened. Payout details are used only to pay the landlord who provided them. Changes to payout details are treated as a security event and may delay the next payout.</p>
    </>,
  },
  {
    id: "transfers",
    title: "Where information is processed",
    body: <>
      <p>Our providers may store or process information outside Kenya. Where they do, we require appropriate safeguards and use providers that protect personal information to a standard consistent with Kenyan law, and we transfer only what is necessary.</p>
    </>,
  },
  {
    id: "security",
    title: "How we protect information",
    body: <>
      <p>We protect information with layered safeguards and review them as the service changes:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>Access limited by role,</strong> enforced in the database as well as in the app, so one landlord or tenant cannot see another's information.</li>
        <li><strong>Private storage</strong> for identity documents and other files, opened only through short-lived, authorised links.</li>
        <li><strong>Encryption</strong> of information in transit between your device and our service, and of sensitive stored credentials.</li>
        <li><strong>Payment safeguards:</strong> payments are confirmed with the provider, duplicates are blocked, and unexpected payments are held for review rather than credited.</li>
        <li><strong>Records of important activity</strong> such as payments, payouts and security events.</li>
        <li><strong>Extra verification</strong> for administrator accounts, and access for staff limited to what their role needs.</li>
      </ul>
      <p><strong>What we ask of you.</strong> Use a strong password that you use nowhere else. Never share your password, verification codes or M-Pesa PIN with anyone, including someone who says they work for us. We will never ask for them by phone or message. Sign out on shared devices, keep your phone number current, and tell us immediately if you suspect someone has accessed your account.</p>
      <p>No system is perfectly secure, and we cannot promise absolute security. We will take the steps described here and in the section below if something goes wrong.</p>
    </>,
  },
  {
    id: "incidents",
    title: "If something goes wrong",
    body: <>
      <p>If we become aware of a breach that puts your personal information at risk, we will contain it, investigate it, and notify the Data Protection Commissioner and affected people within the period required by law, explaining what happened, what information was involved and what you can do. We may also suspend features or require you to reset credentials to protect your account.</p>
      <p>To report a suspected incident or a security weakness, email <Mail /> with “Security” in the subject line. Please see the security reporting rules in the <Link to="/terms#security-reports" className={legalLink}>Terms of Service</Link>.</p>
    </>,
  },
  {
    id: "retention",
    title: "How long we keep information",
    body: <>
      <p>We keep information only as long as needed for the purpose it was collected, to meet legal duties, and to resolve disputes. Financial and audit records may be kept after an account closes, and some are append-only so they cannot be altered, which means they cannot be deleted through the app.</p>
      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead className="text-graphite-400"><tr><th className="p-3 font-medium">Record</th><th className="p-3 font-medium">Kept for</th><th className="p-3 font-medium">Why</th></tr></thead>
          <tbody>{RETENTION.map((r) => (
            <tr key={r.record} className="border-t border-white/10 align-top"><td className="p-3 text-bone">{r.record}</td><td className="p-3">{r.period ?? "As long as needed for the reason shown"}</td><td className="p-3">{r.why}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>,
  },
  {
    id: "your-rights",
    title: "Your rights",
    body: <>
      <p>Under the Data Protection Act, 2019, you may ask us to confirm what we hold about you, give you access to it and a copy of what you provided, correct inaccurate information, delete it where the law allows, restrict or object to certain processing, and withdraw consent. Some records must be kept by law, and we will tell you if that limits a request.</p>
      <p><strong>How to ask:</strong> email <Mail /> with “Privacy request”, from the email address on your account if possible, saying what you want. We may ask for information to confirm it is you, so that nobody else can obtain your data. We respond within the time the law requires.</p>
      <p>You can stop using Google sign-in at any time and remove the app's access in your Google Account settings. That does not by itself delete your HousePlug Kenya account; contact us to request that.</p>
      <p><strong>Complaints.</strong> Please contact us first so we can put things right. You may also complain to the Office of the Data Protection Commissioner of Kenya.</p>
    </>,
  },
  {
    id: "choices",
    title: "Cookies, notifications and your choices",
    body: <>
      <p>The service uses only the browser storage needed to keep you signed in and make the app work. It does not use advertising cookies or cross-site tracking. App notifications appear in your signed-in dashboard. Optional browser push notifications can be turned off in the dashboard or your browser. Landlords may open WhatsApp to send reminders themselves; HousePlug does not send WhatsApp messages automatically.</p>
    </>,
  },
  {
    id: "children-changes",
    title: "Children and changes to this policy",
    body: <>
      <p>The service is for adults arranging or managing rental housing and is not intended for children. If you believe a child has given us personal information, contact us and we will review it.</p>
      <p>We may update this policy as the service or the law changes. We will publish the new version here with a new effective date, and give additional notice, for example in the app or by message, when a change is material. If we start using Google user data for a new purpose, we will update this policy before we do.</p>
    </>,
  },
];

export default function Privacy() {
  return <LegalDoc title="Privacy Policy" sub="How HousePlug Kenya collects, uses and protects personal information." summary={summary} sections={sections} other={{ to: "/terms", label: "Terms of Service" }} />;
}

import { Link } from "react-router-dom";
import { OPERATOR } from "./aboutConfig";
import { LegalDoc, Mail, legalLink, type LegalSection } from "./legalShared";

// LEGAL REVIEW: have a Kenyan lawyer confirm this text before relying on it, in particular section 7 (rent payments), section 8
// (payouts, fees, reversals and set-off), the liability limits and the governing-law clause. The payments sections describe how the
// service really works today (payment provider collects, then pays the landlord, fees deducted and itemised). If that changes, change this.
// DESIGN RULE: say what users may and may not do and what happens to their money. Do not describe internal controls or how the system is built.

const summary = [
  "HousePlug Kenya is a technology service. We are not a party to your tenancy and we do not inspect properties.",
  "Tenants pay exactly the rent they choose, by M-Pesa or card, with no extra charge. Landlords are paid after the payment clears, less the payment provider's fees, which are itemised on every payout.",
  "You are responsible for your account. Keep your sign-in secure, never share codes, and tell us at once if something looks wrong.",
  "Fraud, scraping, probing our systems and abusing payments are not allowed, and can lead to held payouts, suspension and reporting to the authorities.",
  "Good-faith security reports are welcome and there is a safe way to make them.",
  "Kenyan law applies.",
];

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "Agreement and who we are",
    body: <>
      <p>These terms are an agreement between you and {OPERATOR}, which operates HousePlug Kenya. By creating an account, accepting an invitation, or using the service, you accept them together with the <Link to="/privacy" className={legalLink}>Privacy Policy</Link>. If you do not accept them, do not use the service.</p>
      <p>“Landlord” means a person or business that lists or manages property through the service. “Tenant” means a person who has accepted a landlord's invitation to a tenancy. “Visitor” means anyone browsing or requesting a viewing.</p>
    </>,
  },
  {
    id: "our-role",
    title: "What the service is, and is not",
    body: <>
      <p>HousePlug Kenya helps landlords publish listings and manage tenancies, and helps people find homes and request viewings. It is a technology service. Unless a separate written agreement says otherwise, we are not a party to any tenancy, we do not own or inspect listed properties, and we do not guarantee that any listing, landlord, tenant, viewing or payment arrangement is suitable or accurate.</p>
      <p>We are not a bank. Payment processing is provided by licensed payment providers. We record what happens and show it to the people involved.</p>
    </>,
  },
  {
    id: "accounts",
    title: "Accounts and eligibility",
    body: <>
      <p>You must be legally able to enter this agreement and give accurate, current information. You must not impersonate anyone or create an account for someone without their authority.</p>
      <p>Landlord accounts may require email confirmation, contact details, identity and KRA documents, administrator approval and payment of the applicable subscription before listings go live. Google sign-in creates an account but does not bypass any of these steps. Tenants join through a landlord's invitation and any verification steps that apply.</p>
      <p>We may decline, limit or close an account that does not meet these requirements.</p>
    </>,
  },
  {
    id: "account-security",
    title: "Keeping your account secure",
    body: <>
      <p>You are responsible for everything done through your account. To protect you and others, you agree to:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>use a strong password that you do not use anywhere else, and keep it private;</li>
        <li>never share your password, verification codes, or M-Pesa PIN with anyone, including a person claiming to be from HousePlug Kenya. We will never ask for them;</li>
        <li>use any extra verification we offer or require, and complete re-verification when we ask for it;</li>
        <li>keep your phone number and email current, and protect the devices you sign in on;</li>
        <li>sign out on shared devices;</li>
        <li>not let anyone else use your account, and not use anyone else's;</li>
        <li>tell us immediately at <Mail /> if you suspect your account, phone or payout details have been accessed or changed by someone else.</li>
      </ul>
      <p>We may require extra verification before a sensitive action, such as changing payout details, and we may delay a change or a payout while we confirm it is genuine. We are not responsible for loss caused by you sharing credentials or failing to report a compromise promptly, except where the law says otherwise.</p>
    </>,
  },
  {
    id: "listings",
    title: "Listings and content you submit",
    body: <>
      <p>Landlords must have authority to advertise a property and must keep the details, location, rent, deposit, amenities, photos and availability accurate and lawful. Do not post content you have no right to use, personal information without a lawful basis, misleading claims, or anything unlawful or discriminatory.</p>
      <p>You keep your rights in what you submit. You give {OPERATOR} a limited, non-exclusive permission to host, display, resize and use it as needed to operate, secure and promote the service and the relevant listing. You can update or remove listings with the account tools, subject to records we must keep.</p>
    </>,
  },
  {
    id: "viewings",
    title: "Viewings, tenancies and messages",
    body: <>
      <p>A viewing request is not a reservation, a tenancy agreement or a promise that a property will stay available. Landlords and visitors are responsible for confirming details, arranging viewings, taking reasonable care, and deciding whether to enter a tenancy.</p>
      <p>Reminders appear in your signed-in dashboard. Optional phone notifications need browser permission, a supported browser and network access, and may be delayed or unavailable. Landlords may open WhatsApp to review and send a reminder themselves; HousePlug does not send WhatsApp messages automatically. Do not rely on a notification or message as the only record of a payment or an important legal notice.</p>
    </>,
  },
  {
    id: "rent-payments",
    title: "Rent payments",
    body: <>
      <p><strong>How rent is collected.</strong> Rent paid through HousePlug is processed by Paystack. Tenants use the rent payment flow shown in their account; the platform Paybill is for platform purchases, not rent.</p>
      <p><strong>Paying rent.</strong> Tenants pay by M-Pesa or bank card on the payment provider's secure page. You pay exactly the amount you choose, with no extra charge, and all of it counts toward your rent. You may pay part of what you owe, the full balance, or ahead, within the limits shown in the app.</p>
      <p><strong>When a payment counts.</strong> A payment is recorded only after the payment provider confirms it. A page that says you paid, a screenshot or a message is not enough on its own. Your record then updates automatically.</p>
      <p><strong>Mistakes.</strong> Do not pay twice. If a payment cannot be matched automatically, for example it is a duplicate or the wrong amount, it is held and our team will contact you. We may reverse or refund a payment made in error or by fraud.</p>
    </>,
  },
  {
    id: "payouts-fees",
    title: "Landlord payouts and fees",
    body: <>
      <p><strong>Authorisation.</strong> If you collect rent through our payment service, you authorise us to instruct the payment provider to pay you the rent collected, less fees, to the destination you set. Rent paid through the service is processed by the payment provider and paid out to you after it clears.</p>
      <p><strong>Fees.</strong> The payment provider's fees for collecting each payment and for sending your payout are deducted from your payout, never charged to the tenant. Every payout shows the rent collected, each fee and the amount sent to you. Fee levels are set by the provider and may change; we will show current fees and give notice of changes that affect you.</p>
      <p><strong>Timing.</strong> Payouts follow once payments have cleared, which can take about a day, and may be subject to a minimum amount. Delays caused by providers, banks or networks are outside our control.</p>
      <p><strong>Your payout details.</strong> You are responsible for entering them correctly and keeping them up to date. We cannot recover money sent to a wrong destination you gave us. We may hold the next payout after a change to your details while we confirm it is genuine.</p>
      <p><strong>Failed or reversed payouts.</strong> If a payout fails or is returned, the amount goes back to your balance and you are notified. If a payment is later reversed, charged back or found to be fraudulent, we may deduct the amount, and any related fees, from your future payouts or ask you to repay it.</p>
      <p><strong>Taxes.</strong> You are responsible for any tax on the rent you receive.</p>
    </>,
  },
  {
    id: "subscriptions",
    title: "Subscriptions and platform purchases",
    body: <>
      <p>Landlord subscriptions and other platform purchases are separate from rent. Prices and applicable payment fees are shown in the service before you pay and may change for future purchases with notice.</p>
      <p>Except where the law or the service says otherwise, completed digital purchases are not refundable because you changed your mind. This does not limit rights that cannot lawfully be excluded.</p>
    </>,
  },
  {
    id: "prohibited",
    title: "What you must not do",
    body: <>
      <p>You must not:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>use the service for fraud, money laundering, or to pay with stolen cards, accounts or phone lines;</li>
        <li>abuse payments, including false disputes, chargeback abuse, or arrangements to avoid the service's fees or controls;</li>
        <li>access, or try to access, another person's account, information or payments;</li>
        <li>scrape, copy or harvest listings or data, or use bots or automated tools, without our written permission;</li>
        <li>probe, scan or test the service for weaknesses, overload it, or interfere with its security, except as allowed in the section on security reports;</li>
        <li>reverse engineer, copy or resell the service, or remove its protections;</li>
        <li>upload malicious files or content, or send unlawful, abusive or misleading messages;</li>
        <li>unlawfully discriminate in listings or tenancies, or use the service for any unlawful purpose.</li>
      </ul>
    </>,
  },
  {
    id: "fraud-suspension",
    title: "Fraud prevention, holds and suspension",
    body: <>
      <p>To protect users and the service, we may, where reasonably necessary: ask you to verify your identity or details; hold, delay or refuse a payment or payout; reverse a payment; limit, suspend or close an account; hide listings; and report suspected offences to the police, regulators and our payment providers.</p>
      <p>Where it is lawful and safe to do so, we will tell you why and give you a chance to put things right. We may act first, and explain afterwards, where there is an urgent risk. Suspension may pause access or hide listings as described in the service.</p>
    </>,
  },
  {
    id: "security-reports",
    title: "Reporting security problems",
    body: <>
      <p>If you find a weakness in the service, please tell us at <Mail /> with “Security” in the subject. We welcome good-faith reports. We ask that you:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>report it promptly and give us enough detail to reproduce it;</li>
        <li>do not access, change, copy or delete anyone else's information or money, beyond the minimum needed to show the problem;</li>
        <li>do not disrupt the service, run denial-of-service attacks, or use social engineering against users or staff;</li>
        <li>give us reasonable time to fix the problem before you disclose it to anyone else.</li>
      </ul>
      <p>If you act in good faith within these rules, we will not take legal action against you for the report. We cannot promise a reward.</p>
    </>,
  },
  {
    id: "third-parties",
    title: "Third-party services and availability",
    body: <>
      <p>The service depends on third parties such as payment, communications and hosting providers. Their services follow their own terms and can be unavailable or change. We are not responsible for systems beyond our reasonable control.</p>
      <p>We aim to keep the service available and secure but do not promise it will be uninterrupted or error-free. We may change, pause or discontinue features, giving reasonable notice where practicable.</p>
    </>,
  },
  {
    id: "ip",
    title: "Our property",
    body: <><p>The HousePlug Kenya name, logo, software and design belong to {OPERATOR} or its licensors. You may use the service as these terms allow, but you do not gain any ownership in it.</p></>,
  },
  {
    id: "liability",
    title: "Liability and responsibility",
    body: <>
      <p>To the extent the law allows, {OPERATOR} is not liable for indirect or consequential loss; for loss caused by inaccurate information supplied by users; for loss arising from a third party's network, payment or messaging service; or for loss caused by your failure to keep your account secure. Where we are liable, our total liability for a claim is limited to the fees you paid us for the service in the twelve months before the claim, to the extent the law allows.</p>
      <p>You are responsible for loss we suffer because of your breach of these terms or your unlawful use of the service, to the extent the law allows. Nothing here excludes or limits liability or consumer rights that cannot lawfully be excluded or limited.</p>
    </>,
  },
  {
    id: "ending-changes-law",
    title: "Ending, changes and governing law",
    body: <>
      <p>You may stop using the service at any time. We may end or suspend access as described above. Rights and duties that by their nature continue, such as payment obligations, records and liability, continue after an account ends.</p>
      <p>We may update these terms by publishing a new version with a new effective date, and we will give additional notice, in the app or by message, of material changes. Continuing to use the service after the effective date means you accept the new terms to the extent the law allows. If a provision is found unenforceable, the rest continues.</p>
      <p>These terms are governed by the laws of Kenya. We will first try to resolve any dispute through good-faith discussion; if that does not work, the courts of Kenya have jurisdiction, subject to any mandatory consumer protections.</p>
      <p>Questions or complaints: <Mail />.</p>
    </>,
  },
];

export default function Terms() {
  return <LegalDoc title="Terms of Service" sub="The rules for using HousePlug Kenya." summary={summary} sections={sections} other={{ to: "/privacy", label: "Privacy Policy" }} />;
}

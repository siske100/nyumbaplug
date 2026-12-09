/**
 * Wordmarks for the payment partners shown on the Integrations page.
 * These are drawn to match the partners' public marks closely, but they are stand-ins: for production use, replace each with the file
 * the partner publishes in its brand kit (Safaricom M-PESA brand centre, Paystack press kit) and keep the same component names.
 */
type LogoProps = { className?: string; title?: string };

export function MpesaLogo({ className = "h-7 w-auto", title = "M-PESA" }: LogoProps) {
  return (
    <svg className={className} viewBox="0 0 132 36" role="img" aria-label={title} xmlns="http://www.w3.org/2000/svg">
      <text x="0" y="27" fontFamily="'Arial Black', 'Helvetica Neue', Arial, sans-serif" fontWeight="900" fontSize="27" fill="#4FB233" letterSpacing="-0.5">M-PESA</text>
      <path d="M31 8c4-5 10-5 13-1-4-2-8-1-13 1z" fill="#E4002B" />
    </svg>
  );
}

export function SafaricomMpesaLogo({ className = "h-12 w-auto" }: LogoProps) {
  return (
    <svg className={className} viewBox="0 0 150 52" role="img" aria-label="Safaricom M-PESA" xmlns="http://www.w3.org/2000/svg">
      <text x="2" y="20" fontFamily="'Arial Black', 'Helvetica Neue', Arial, sans-serif" fontWeight="900" fontSize="20" fill="#E4002B" letterSpacing="-0.6">Safaricom</text>
      <path d="M2 27c10-7 24-7 36-3" stroke="#E4002B" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <text x="26" y="47" fontFamily="'Arial Black', 'Helvetica Neue', Arial, sans-serif" fontWeight="900" fontSize="22" fill="#4FB233" letterSpacing="-0.5">M-PESA</text>
    </svg>
  );
}

export function PaystackLogo({ className = "h-9 w-auto" }: LogoProps) {
  return (
    <svg className={className} viewBox="0 0 150 40" role="img" aria-label="Paystack" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="4" width="30" height="7" rx="3.5" fill="#00C3F7" />
      <rect x="0" y="16.5" width="30" height="7" rx="3.5" fill="#00C3F7" />
      <rect x="0" y="29" width="18" height="7" rx="3.5" fill="#00C3F7" />
      <text x="40" y="29" fontFamily="'Helvetica Neue', Arial, sans-serif" fontWeight="700" fontSize="25" fill="#011B33" letterSpacing="-0.6">paystack</text>
    </svg>
  );
}

export function VisaLogo({ className = "h-5 w-auto" }: LogoProps) {
  return (
    <svg className={className} viewBox="0 0 60 20" role="img" aria-label="Visa" xmlns="http://www.w3.org/2000/svg">
      <text x="1" y="17" fontFamily="'Times New Roman', Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="21" fill="#1A1F71" letterSpacing="-0.5">VISA</text>
    </svg>
  );
}

export function MastercardLogo({ className = "h-6 w-auto" }: LogoProps) {
  return (
    <svg className={className} viewBox="0 0 40 24" role="img" aria-label="Mastercard" xmlns="http://www.w3.org/2000/svg">
      <circle cx="14" cy="12" r="11" fill="#EB001B" />
      <circle cx="26" cy="12" r="11" fill="#F79E1B" />
      <path d="M20 3.2a11 11 0 0 1 0 17.6 11 11 0 0 1 0-17.6z" fill="#FF5F00" />
    </svg>
  );
}

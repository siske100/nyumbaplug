/** One place for the public contact details and social pages. Change a value here and the header, footer and About page follow. */

const CALL_NUMBER = "0142719885";                              // calls, WhatsApp and SMS all go to this one number
const INTERNATIONAL = `254${CALL_NUMBER.slice(1)}`;

export const CONTACT = {
  display: "0142 719 885",
  call: `tel:+${INTERNATIONAL}`,
  whatsapp: `https://wa.me/${INTERNATIONAL}`,
  sms: `sms:+${INTERNATIONAL}`,
} as const;

/**
 * The HousePlug Kenya social pages. The WhatsApp link is the real number above.
 */
const HANDLE = "nyumbaplug_ke";
export const SOCIALS = [
  { name: "Instagram", href: `https://www.instagram.com/${HANDLE}` },
  { name: "WhatsApp", href: CONTACT.whatsapp },
  { name: "TikTok", href: `https://www.tiktok.com/@${HANDLE}` },
  { name: "Facebook", href: `https://www.facebook.com/${HANDLE}` },
  { name: "X (Twitter)", href: `https://x.com/${HANDLE}` },
] as const;

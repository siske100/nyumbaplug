// The text of the subscription reminder, shown as an in-app notification (320 characters at most).

const clean = (name: string | null | undefined) => {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  const letters = first.replace(/[^A-Za-z'-]/g, "").slice(0, 12);
  return letters || "there";
};

export function reminderText(i: { name: string | null; price: number; daysLeft: number; state: string }): string {
  const who = clean(i.name);
  if (i.state === "expired" || i.daysLeft <= 0) {
    return `Hello ${who}, your HousePlug Kenya subscription has expired. Call or WhatsApp 0142719885 to reactivate and keep your houses listed.`;
  }
  const days = i.daysLeft === 1 ? "1 day" : `${i.daysLeft} days`;
  return `Hello ${who}, your HousePlug Kenya subscription of KES ${i.price} expires in ${days}. Renew to keep your houses listed. Help: 0142719885`;
}

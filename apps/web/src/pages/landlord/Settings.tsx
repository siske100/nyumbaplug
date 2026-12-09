import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api } from "@/api";
import type { AccountActivity, AccountDeletion, AccountProfile, AccountSecurity } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Field } from "@/components/ui/Field";
import { ErrorNote } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { Turnstile } from "@/components/ui/Turnstile";
import { useLive, useLiveMutation } from "@/features/live";
import { usePushNotifications } from "@/features/usePush";
import { fmtDate } from "@/lib/format";
import { qk } from "@/lib/queryKeys";
import { kenyanPhone, normalizePhone, passwordSchema } from "@/lib/validation";

const ACTIVITY_TEXT: Record<AccountActivity["action"], string> = {
  password_changed: "Password changed",
  profile_updated: "Profile details updated",
  account_deletion_requested: "Account closure requested",
};

const initialsOf = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "HP";
const when = (iso: string) => new Date(iso).toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** A card with a title, one line of context and its content. No icons: the words carry it. */
function Card({ title, note, children, className }: { title: string; note?: string; children: ReactNode; className?: string }) {
  return (
    <Panel className={`grid content-start gap-4 p-5 sm:p-6 ${className ?? ""}`}>
      <div>
        <h2 className="text-lg font-bold">{title}</h2>
        {note && <p className="mt-1 text-sm text-[var(--hp-text-3)]">{note}</p>}
      </div>
      {children}
    </Panel>
  );
}

function Switch({ on, onChange, disabled, label, describedBy }: { on: boolean; onChange: () => void; disabled?: boolean; label: string; describedBy?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} aria-describedby={describedBy} disabled={disabled} onClick={onChange}
      className="grid size-12 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hp-accent)] disabled:cursor-not-allowed disabled:opacity-50">
      <span aria-hidden className={`relative h-7 w-12 rounded-full border transition-colors duration-200 motion-reduce:transition-none ${on ? "border-transparent bg-[var(--hp-accent)]" : "border-[var(--hp-border-strong)] bg-[var(--hp-surface-sunken)]"}`}>
        <span className={`absolute left-0.5 top-0.5 size-6 rounded-full bg-white shadow transition-transform duration-200 motion-reduce:transition-none ${on ? "translate-x-5" : "translate-x-0"}`} />
      </span>
    </button>
  );
}

function ProfileCard({ profile }: { profile: AccountProfile }) {
  const qc = useQueryClient();
  const [fullName, setFullName] = useState(profile.fullName);
  const [businessName, setBusinessName] = useState(profile.businessName ?? "");
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const save = useLiveMutation("landlord", async () => {
    await api.account.updateProfile({ fullName: fullName.trim(), businessName: businessName.trim(), phone });
    await qc.invalidateQueries({ queryKey: qk.session });
  });

  useEffect(() => { setFullName(profile.fullName); setBusinessName(profile.businessName ?? ""); setPhone(profile.phone ?? ""); }, [profile]);

  const dirty = fullName.trim() !== profile.fullName || businessName.trim() !== (profile.businessName ?? "") || (!profile.phoneVerified && normalizePhone(phone) !== (profile.phone ?? ""));

  const submit = () => {
    const next: Record<string, string> = {};
    if (fullName.trim().length < 2 || fullName.trim().length > 80) next.fullName = "Enter your full name";
    if (businessName.trim() && (businessName.trim().length < 2 || businessName.trim().length > 120)) next.businessName = "Business name must be 2 to 120 characters";
    if (!profile.phoneVerified && !kenyanPhone.safeParse(phone).success) next.phone = "Enter a valid Kenyan phone number, like 0712 345 678";
    setErrors(next);
    setSaved(false);
    if (Object.keys(next).length) return;
    save.mutate(undefined, { onSuccess: () => setSaved(true) });
  };

  return (
    <Card title="Profile and business" note="Shown to your team and on your receipts.">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" value={fullName} maxLength={80} autoComplete="name" onChange={(e) => setFullName(e.target.value)} error={errors.fullName} />
        <Field label="Business name" value={businessName} maxLength={120} autoComplete="organization" onChange={(e) => setBusinessName(e.target.value)} error={errors.businessName} hint="Optional" />
        <div>
          <span className="mb-1.5 block text-sm text-graphite-200">Country</span>
          <div className="flex w-full items-center gap-3 rounded-[10px] border border-[var(--hp-border)] bg-[var(--hp-surface-sunken)] px-3.5 py-2.5 text-[var(--hp-text-2)]">
            <span className="rounded-md bg-[var(--hp-surface)] px-1.5 py-0.5 text-xs font-semibold">+254</span>Kenya
          </div>
        </div>
        <Field label="Phone" inputMode="tel" autoComplete="tel" value={phone} disabled={profile.phoneVerified} onChange={(e) => setPhone(e.target.value)} error={errors.phone}
          hint={profile.phoneVerified ? "Verified. This number is tied to your payments, so it cannot be changed here. Contact support if it changed." : "Not verified yet. You can still correct it."} />
      </div>
      <Field label="Email" type="email" value={profile.email} readOnly aria-readonly="true" className="[&_input]:cursor-not-allowed [&_input]:opacity-70" hint="This is your login email. Contact support to change it." />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--hp-line)] pt-4">
        <p role="status" className="text-sm text-[var(--hp-ok)]">{saved && !dirty ? "Saved" : ""}</p>
        <div className="flex items-center gap-3">
          <Link to="/landlord/support" className="text-sm font-semibold text-[var(--hp-accent)]">Contact support</Link>
          <Button loading={save.isPending} disabled={!dirty} onClick={submit}>Save changes</Button>
        </div>
      </div>
      <ErrorNote error={save.error} />
    </Card>
  );
}

function PasswordCard({ security }: { security: AccountSecurity }) {
  const qc = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const change = useMutation({
    mutationFn: () => api.account.changePassword(current, next),
    onSuccess: async () => { setCurrent(""); setNext(""); setDone(true); await qc.invalidateQueries({ queryKey: ["landlord"] }); },
  });

  if (!security.canChangePassword) {
    return (
      <Card title="Password" note="Your sign-in is handled by Google.">
        <p className="rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] bg-[var(--hp-surface-sunken)] p-4 text-sm leading-6 text-[var(--hp-text-2)]">
          You signed in with Google, so there is no HousePlug password to set or change. To protect your Google sign-in, change your password or turn on 2-step verification in your Google account.
        </p>
      </Card>
    );
  }

  const submit = () => {
    const e: Record<string, string> = {};
    if (!current) e.current = "Enter your current password";
    const parsed = passwordSchema.safeParse(next);
    if (!parsed.success) e.next = parsed.error.issues[0]?.message ?? "Choose a stronger password";
    else if (next === current) e.next = "Choose a password you have not used before";
    setErrors(e);
    setDone(false);
    if (Object.keys(e).length) return;
    change.mutate();
  };

  return (
    <Card title="Password" note="At least 10 characters, with letters and numbers. Changing it signs out your other devices.">
      <Field label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.current} placeholder="Enter your current password" />
      <Field label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} error={errors.next} placeholder="Create a new password" />
      <Turnstile action="password-change" />
      <Button variant="glass" loading={change.isPending} disabled={!current || !next} onClick={submit}>Change password</Button>
      <ErrorNote error={change.error} />
      {done && <p role="status" className="text-sm text-[var(--hp-ok)]">Password changed. Your other devices have been signed out.</p>}
    </Card>
  );
}

function NotificationsCard() {
  const push = usePushNotifications();
  const unavailable = !push.supported ? "Browser notifications are not available in this browser." : !push.subscribed && !push.publicKey ? "Browser notifications are not set up yet." : "";
  return (
    <Card title="Notifications" note="New messages and reminders, in this browser.">
      <div className={`flex items-center justify-between gap-4 rounded-[var(--hp-radius-sm)] border p-4 ${push.subscribed ? "border-[color:var(--hp-accent)] bg-[var(--hp-accent-soft)]" : "border-[var(--hp-line)] bg-[var(--hp-surface-sunken)]"}`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold">Phone pop-ups</p>
            <span className={`rounded-full px-2 py-0.5 text-[0.7rem] font-bold uppercase tracking-wide ${push.subscribed ? "bg-[var(--hp-accent)] text-white" : "bg-[var(--hp-surface)] text-[var(--hp-text-3)]"}`}>
              {push.subscribed ? "On" : "Off"}
            </span>
          </div>
          <p id="phone-notifications-description" className="mt-1 text-sm text-[var(--hp-text-2)]">Alerts for new messages and reminders on this device.</p>
        </div>
        <Switch on={push.subscribed} label="Phone notifications" describedBy="phone-notifications-description" disabled={!!unavailable || push.busy} onChange={() => void push.toggle()} />
      </div>
      {unavailable && <p className="text-xs text-[var(--hp-text-3)]">{unavailable}</p>}
      {push.error && <p role="alert" className="text-sm text-[var(--hp-danger)]">{push.error}</p>}
      <p className="text-xs leading-5 text-[var(--hp-text-3)]">Pop-ups use your device's default notification sound. Allow sound for this site in your browser or device settings; silent mode or Focus can mute alerts.</p>
      <p className="text-xs text-[var(--hp-text-3)]">On iPhone, add this website to your Home Screen first.</p>
    </Card>
  );
}

function SecurityCard({ security }: { security: AccountSecurity }) {
  return (
    <Card title="Security" note="Where you are signed in, and what happened on your account lately." className="lg:col-span-2">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="grid content-start gap-5">
          <div className="flex items-center justify-between gap-3 rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] p-4">
            <div className="min-w-0"><p className="truncate font-semibold">{security.email}</p><p className="text-sm text-[var(--hp-text-3)]">{security.signInMethod === "google" ? "Signed in with Google" : "Signed in with email and password"}</p></div>
            <Chip tone={security.emailConfirmed ? "ok" : "danger"}>{security.emailConfirmed ? "Confirmed" : "Not confirmed"}</Chip>
          </div>
          <div>
            <p className="hp-eyebrow mb-2">This device</p>
            <div className="flex items-center justify-between gap-3 rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] p-4">
              <div><p className="font-semibold">{security.device.label}</p><p className="text-sm text-[var(--hp-text-3)]">{security.device.signedInAt ? `Signed in ${fmtDate(security.device.signedInAt)}` : "Signed in"}</p></div>
              <Chip tone="ok">This device</Chip>
            </div>
            <p className="mt-2 text-xs text-[var(--hp-text-3)]">{security.canChangePassword ? "Changing your password signs out every other device." : "To sign out other devices, change your Google password."}</p>
          </div>
        </div>
        <div>
          <p className="hp-eyebrow mb-2">Recent activity</p>
          {security.activity.length === 0
            ? <p className="rounded-[var(--hp-radius-sm)] border border-dashed border-[var(--hp-border-strong)] p-4 text-sm text-[var(--hp-text-3)]">Nothing unusual. Password and profile changes show here.</p>
            : <ul className="hp-list">{security.activity.map((a, i) => <li key={`${a.at}-${i}`} className="flex items-center justify-between gap-3"><span className="font-semibold">{ACTIVITY_TEXT[a.action]}</span><span className="text-sm text-[var(--hp-text-3)]">{when(a.at)}</span></li>)}</ul>}
        </div>
      </div>
    </Card>
  );
}

function DeleteCard({ security }: { security: AccountSecurity }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [password, setPassword] = useState("");
  const [result, setResult] = useState<AccountDeletion | null>(null);
  const needsPassword = security.signInMethod === "password";
  const remove = useMutation({
    mutationFn: () => api.account.deleteAccount({ confirm, ...(needsPassword ? { password } : {}) }),
    onSuccess: (r) => {
      setResult(r);
      if (r.state === "deleted") { qc.clear(); navigate("/", { replace: true }); }
    },
  });
  const ready = confirm === "DELETE" && (!needsPassword || password.length > 0);

  return (
    <Panel className="grid gap-4 border-[color:var(--hp-danger)]/30 p-5 sm:p-6 lg:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-lg font-bold">Delete account</h2>
          <p className="mt-1 text-sm text-[var(--hp-text-3)]">Permanently remove your account and its data, and end your team's access. You cannot delete while you still have tenants or a payout on its way. Payment records we are required to keep are closed by our team instead. This cannot be undone.</p>
        </div>
        {!open && <button type="button" onClick={() => setOpen(true)} className="rounded-[11px] border border-[color:var(--hp-danger)]/50 px-4 py-2.5 text-[0.95rem] font-semibold text-[var(--hp-danger)] transition-colors hover:bg-[color:var(--hp-danger)]/10">Delete account</button>}
      </div>
      {open && result?.state !== "requested" && (
        <div className="grid max-w-xl gap-4 border-t border-[var(--hp-line)] pt-4">
          <Field label="Type DELETE to confirm" value={confirm} autoComplete="off" onChange={(e) => setConfirm(e.target.value)} />
          {needsPassword && <Field label="Your password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
          {needsPassword && <Turnstile action="account-delete" />}
          <ErrorNote error={remove.error} />
          {result?.state === "blocked" && (
            <div role="alert" className="rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] bg-[var(--hp-surface-sunken)] p-4 text-sm">
              <p className="font-semibold">Your account cannot be deleted yet</p>
              <ul className="mt-2 list-disc pl-5 text-[var(--hp-text-2)]">{result.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={!ready || remove.isPending} onClick={() => { setResult(null); remove.mutate(); }}
              className="rounded-[11px] bg-[var(--hp-danger)] px-4 py-2.5 text-[0.95rem] font-semibold text-white transition-[filter] hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50">
              {remove.isPending ? "Deleting…" : "Permanently delete my account"}
            </button>
            <Button variant="ghost" onClick={() => { setOpen(false); setConfirm(""); setPassword(""); setResult(null); }}>Keep my account</Button>
          </div>
        </div>
      )}
      {result?.state === "requested" && (
        <p role="status" className="max-w-xl rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] bg-[var(--hp-surface-sunken)] p-4 text-sm leading-6 text-[var(--hp-text-2)]">
          Your request is with our team. Your account holds payment records we must keep, so we close it by hand and confirm to your email.
        </p>
      )}
    </Panel>
  );
}

export default function Settings() {
  const profile = useLive<AccountProfile>("landlord", "account-profile", () => api.account.profile());
  const security = useLive<AccountSecurity>("landlord", "account-security", () => api.account.security());
  const sub = useLive("landlord", "subscription", () => api.landlord.subscription());
  const p = profile.data;
  const plan = sub.data;

  return (
    <div className="grid gap-5">
      <Panel tone="hero" className="flex flex-wrap items-center justify-between gap-5 p-5 sm:p-6">
        <div className="flex min-w-0 items-center gap-4">
          <span className="dashboard-avatar grid size-14 shrink-0 place-items-center rounded-full text-lg font-bold" aria-hidden>{initialsOf(p?.fullName ?? "")}</span>
          <div className="min-w-0">
            <h2 className="truncate text-2xl sm:text-3xl">{p?.fullName || "Your account"}</h2>
            <p className="truncate text-sm text-[var(--hp-text-3)]">{[p?.businessName, p?.email].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        {plan && (
          <div className="flex items-center gap-5 rounded-[var(--hp-radius-sm)] border border-[var(--hp-line)] bg-[var(--hp-surface-sunken)] px-5 py-3">
            <div>
              <p className="hp-eyebrow">{plan.isTrial ? "Free trial" : "Plan"}</p>
              <p className="text-2xl font-bold tabular-nums">{plan.daysLeft ?? 0}<span className="ml-1.5 text-sm font-medium text-[var(--hp-text-3)]">{plan.daysLeft === 1 ? "day left" : "days left"}</span></p>
            </div>
            <Link to="/landlord/plan" className="text-sm font-semibold text-[var(--hp-accent)]">Manage</Link>
          </div>
        )}
      </Panel>
      <ErrorNote error={profile.error ?? security.error} />

      {(profile.isPending || security.isPending) && !p ? <p className="text-sm text-[var(--hp-text-3)]">Loading your settings…</p> : null}
      {p && security.data && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <ProfileCard profile={p} />
          <div className="grid content-start gap-5">
            <NotificationsCard />
            <PasswordCard security={security.data} />
          </div>
          <SecurityCard security={security.data} />
          <DeleteCard security={security.data} />
        </div>
      )}
    </div>
  );
}

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams, Link } from "react-router-dom";
import { DEFAULT_PLAN, planByCode } from "@rh/shared";
import { Mail, Phone, UserRound } from "lucide-react";
import { api } from "@/api";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/Button";
import { OtpField, type OtpStatus } from "@/components/ui/OtpField";
import { Field } from "@/components/ui/Field";
import { Turnstile } from "@/components/ui/Turnstile";
import { homeFor, useSession } from "@/features/auth/useSession";
import { useCooldown } from "@/lib/useCooldown";
import { ApiError } from "@/lib/queryClient";
import { qk } from "@/lib/queryKeys";
import { landlordSignUpSchema } from "@/lib/validation";
import { formatKes } from "@/lib/format";

export default function SignUp({ variant = "landlord" }: { variant?: "landlord" | "ambassador" }) {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const returnTo = params.get("next");
  const [email, setEmail] = useState(params.get("confirm") ?? "");
  const [step, setStep] = useState<"form" | "code">(params.get("confirm") ? "code" : "form");
  const [form, setForm] = useState({ name: "", phone: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [code, setCode] = useState("");
  const [otp, setOtp] = useState<OtpStatus>("idle");
  const ambassador = variant === "ambassador";
  const ref = (params.get("ref") ?? "").trim().toUpperCase().slice(0, 10);
  const cooldown = useCooldown();
  const plan = planByCode(DEFAULT_PLAN);

  const create = useMutation({
    mutationFn: () => {
      const input = landlordSignUpSchema.parse({ ...form, email });
      return ambassador ? api.signUpMarketplace(input, "ambassador") : api.signUpLandlord({ ...input, ...(ref ? { ref } : {}) });
    },
    onSuccess: () => { setStep("code"); cooldown.start(60); },
  });
  const verify = useMutation({
    mutationFn: (value: string) => api.verifyEmailCode(email, value),
    onMutate: () => setOtp("checking"),
    onSuccess: (s) => {
      setOtp("accepted");
      // Let the green confirmation show before the app moves on.
      window.setTimeout(() => {
        qc.setQueryData(qk.session, s);
        const fallback = s ? homeFor(s.role) : ambassador ? "/ambassador" : "/landlord";
        navigate(returnTo?.startsWith("/") ? returnTo : fallback, { replace: true });
      }, 700);
    },
    onError: (error) => setOtp(error instanceof ApiError && error.status === 400 ? "wrong" : "idle"),
  });
  const resend = useMutation({ mutationFn: () => api.resendEmailCode(email), onSuccess: () => cooldown.start(60) });
  const google = useMutation({ mutationFn: () => api.signInWithGoogle() });

  if (session) return <Navigate to={homeFor(session.role)} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = landlordSignUpSchema.safeParse({ ...form, email });
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
      setErrors(errs);
      return;
    }
    setErrors({});
    create.mutate();
  };
  const failure = [create.error, otp === "wrong" ? null : verify.error, resend.error, google.error].find(Boolean);

  return (
    <AuthShell active="sign-up">
      <div className="auth-form-content">
        {step === "form" ? (
          <>
            <div className="auth-form-heading">
              <h1>{ambassador ? "Become an ambassador" : "Create your account"}</h1>
              <p>{ambassador ? "Create your account, confirm your email, then send your ID so our team can verify you. You will need an authenticator app on your phone." : "Join HousePlug to manage your properties and tenants in one place."}</p>
            </div>
            {!ambassador && <p className="auth-supporting-link">Just looking? <Link to="/demo">Try the demo</Link></p>}
            {!ambassador && ref && <p className="auth-referral">Referred by code <strong>{ref}</strong>. It is saved when you sign up.</p>}
            {!ambassador && <>
              <div className="auth-plan-note">
                <strong>One simple landlord plan</strong>
                <p>{formatKes(plan.price)} / month for up to {plan.houseLimit} houses, then {formatKes(plan.extraHousePrice ?? 0)} per extra house.</p>
                <small>Your first 14 days are free once you are verified. No plan selection is needed.</small>
              </div>
              <Button variant="glass" className="auth-secondary-button mt-5 w-full" loading={google.isPending} onClick={() => google.mutate()}>
                <GoogleMark /> Continue with Google
              </Button>
              <div className="auth-divider"><span />or sign up with email<span /></div>
            </>}
            <form onSubmit={submit} noValidate className="grid gap-4">
              <Field theme="auth" labelClassName="auth-label" label="Full name" autoComplete="name" icon={<UserRound size={17} aria-hidden />} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} />
              <Field theme="auth" labelClassName="auth-label" label="Email" type="email" autoComplete="email" icon={<Mail size={17} aria-hidden />} value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
              <Field theme="auth" labelClassName="auth-label" label="Phone number" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" icon={<Phone size={17} aria-hidden />} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} error={errors.phone} hint="Used for M-Pesa prompts and account messages" />
              <Field theme="auth" labelClassName="auth-label" label="Password" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} error={errors.password} hint="At least 10 characters, with letters and numbers" />
              {failure instanceof ApiError && <p role="alert" className="auth-error">{failure.message}</p>}
              <Turnstile action="sign-up" />
              <Button className="auth-primary-button" type="submit" loading={create.isPending}>Sign Up</Button>
            </form>
            <p className="auth-legal">
              By continuing with Google or creating an account, you agree to the <Link to="/terms">Terms of Service</Link> and acknowledge the <Link to="/privacy">Privacy Policy</Link>.
            </p>
          </>
        ) : (
          <>
            <div className="auth-form-heading">
              <h1>Check your email</h1>
              <p>We sent a 6-digit code to <strong>{email}</strong>. It expires in 10 minutes.</p>
            </div>
            <form className="mt-6 grid gap-4" onSubmit={(e) => { e.preventDefault(); if (code.length === 6 && !verify.isPending) verify.mutate(code); }}>
              <OtpField label="Confirmation code" value={code} onChange={setCode} onComplete={(value) => verify.mutate(value)} status={otp} hint="Type it, paste it, or tap the suggestion on your keyboard." />
              {failure instanceof ApiError && <p role="alert" className="auth-error">{failure.message}</p>}
              <Button className="auth-primary-button" type="submit" loading={verify.isPending} disabled={code.length !== 6 || otp === "accepted"}>Confirm email</Button>
              <Button className="auth-resend-button" variant="ghost" disabled={cooldown.left > 0 || resend.isPending} onClick={() => resend.mutate()}>
                {cooldown.left > 0 ? `Send again in ${cooldown.left}s` : "Send the code again"}
              </Button>
            </form>
          </>
        )}
      </div>
    </AuthShell>
  );
}

function GoogleMark() {
  return <svg viewBox="0 0 24 24" className="size-4.5" aria-hidden><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.8-5.5 3.8a6 6 0 1 1 0-12c1.9 0 3.2.8 3.9 1.5l2.7-2.6A9.9 9.9 0 0 0 12 2a10 10 0 1 0 0 20c5.8 0 9.6-4 9.6-9.8 0-.7-.1-1.2-.2-2z"/></svg>;
}

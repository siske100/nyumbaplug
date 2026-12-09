import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { LockKeyhole, Mail } from "lucide-react";
import { passwordSchema } from "@rh/shared";
import { api } from "@/api";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { OtpField, type OtpStatus } from "@/components/ui/OtpField";
import { Turnstile } from "@/components/ui/Turnstile";
import { homeFor } from "@/features/auth/useSession";
import { ApiError } from "@/lib/queryClient";
import { qk } from "@/lib/queryKeys";
import { useCooldown } from "@/lib/useCooldown";

type Step = "email" | "code" | "password" | "done";
const looksLikeEmail = (value: string) => /^\S+@\S+\.\S+$/.test(value.trim());

/** Reset by emailed code, or by the link in the same email. Both end at the same new-password step. */
export default function ForgotPassword() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [emailError, setEmailError] = useState("");
  const [code, setCode] = useState("");
  const [otp, setOtp] = useState<OtpStatus>("idle");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const cooldown = useCooldown();

  // Arriving from the link in the email skips straight to choosing a password.
  useEffect(() => api.watchPasswordRecovery(() => setStep("password")), []);

  const request = useMutation({
    mutationFn: () => api.requestPasswordReset(email),
    onSuccess: () => { setCode(""); setOtp("idle"); setStep("code"); cooldown.start(60); },
  });
  const verify = useMutation({
    mutationFn: (value: string) => api.verifyPasswordResetCode(email, value),
    onMutate: () => setOtp("checking"),
    onSuccess: () => { setOtp("accepted"); window.setTimeout(() => setStep("password"), 650); },
    onError: (error) => setOtp(error instanceof ApiError && error.status === 400 ? "wrong" : "idle"),
  });
  const save = useMutation({
    mutationFn: () => api.setNewPassword(password),
    onSuccess: (session) => {
      setStep("done");
      window.setTimeout(() => {
        if (session) { qc.setQueryData(qk.session, session); navigate(homeFor(session.role), { replace: true }); }
        else navigate("/sign-in", { replace: true });
      }, 1600);
    },
  });

  const sendCode = (event: FormEvent) => {
    event.preventDefault();
    if (!looksLikeEmail(email)) { setEmailError("Enter the email you signed up with"); return; }
    setEmailError("");
    request.mutate();
  };
  const savePassword = (event: FormEvent) => {
    event.preventDefault();
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) { setPasswordError(parsed.error.issues[0]?.message ?? "Choose a stronger password"); return; }
    if (password !== again) { setPasswordError("The two passwords do not match"); return; }
    setPasswordError("");
    save.mutate();
  };
  const resend = () => request.mutate();

  const problem = (step === "email" ? request.error : step === "code" ? (verify.error && otp !== "wrong" ? verify.error : request.error) : save.error);

  return (
    <AuthShell active="sign-in">
      <div className="auth-form-content">
        {step === "email" && (
          <>
            <div className="auth-form-heading">
              <h1>Reset your password</h1>
              <p>Enter the email you signed up with and we will send you a 6-digit code.</p>
            </div>
            <form onSubmit={sendCode} noValidate className="mt-6 grid gap-4">
              <Field theme="auth" labelClassName="auth-label" label="Email" type="email" autoComplete="email" autoFocus icon={<Mail size={17} aria-hidden />} value={email} onChange={(e) => setEmail(e.target.value)} error={emailError} />
              {problem instanceof ApiError && <p role="alert" className="auth-error">{problem.message}</p>}
              <Turnstile action="password-reset" />
              <Button className="auth-primary-button" type="submit" loading={request.isPending}>Send code</Button>
            </form>
            <p className="auth-supporting-link"><Link to="/sign-in">Back to sign in</Link></p>
          </>
        )}

        {step === "code" && (
          <>
            <div className="auth-form-heading">
              <h1>Check your email</h1>
              <p>If there is an account for <strong>{email}</strong>, a 6-digit code is on its way. It works for 10 minutes.</p>
            </div>
            <form className="mt-6 grid gap-4" onSubmit={(e) => { e.preventDefault(); if (code.length === 6 && !verify.isPending) verify.mutate(code); }}>
              <OtpField label="Reset code" value={code} onChange={setCode} onComplete={(value) => verify.mutate(value)} status={otp} hint="Type it, paste it, or tap the suggestion on your keyboard." />
              {problem instanceof ApiError && <p role="alert" className="auth-error">{problem.message}</p>}
              <Button className="auth-primary-button" type="submit" loading={verify.isPending} disabled={code.length !== 6 || otp === "accepted"}>Confirm code</Button>
              <Button className="auth-resend-button" variant="ghost" type="button" disabled={cooldown.left > 0 || request.isPending} onClick={resend}>
                {cooldown.left > 0 ? `Send again in ${cooldown.left}s` : "Send a new code"}
              </Button>
            </form>
            <p className="auth-supporting-link"><button type="button" className="auth-linklike" onClick={() => { setStep("email"); setCode(""); setOtp("idle"); }}>Use a different email</button></p>
          </>
        )}

        {step === "password" && (
          <>
            <div className="auth-form-heading">
              <h1>Choose a new password</h1>
              <p>Use at least 10 characters with letters and numbers. You will be signed out on your other devices.</p>
            </div>
            <form onSubmit={savePassword} noValidate className="mt-6 grid gap-4">
              <Field theme="auth" labelClassName="auth-label" label="New password" type="password" autoComplete="new-password" autoFocus icon={<LockKeyhole size={17} aria-hidden />} value={password} onChange={(e) => setPassword(e.target.value)} />
              <Field theme="auth" labelClassName="auth-label" label="Type it again" type="password" autoComplete="new-password" icon={<LockKeyhole size={17} aria-hidden />} value={again} onChange={(e) => setAgain(e.target.value)} error={passwordError} />
              {problem instanceof ApiError && <p role="alert" className="auth-error">{problem.message}</p>}
              <Button className="auth-primary-button" type="submit" loading={save.isPending}>Save password</Button>
            </form>
          </>
        )}

        {step === "done" && (
          <div className="auth-form-heading" role="status">
            <h1>Password changed</h1>
            <p>You are signed in. Other devices have been signed out. Taking you to your account…</p>
          </div>
        )}
      </div>
    </AuthShell>
  );
}

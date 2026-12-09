import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "@/api";
import type { Role, Session } from "@/api/types";
import { Mail, LockKeyhole } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Turnstile } from "@/components/ui/Turnstile";
import { homeFor, useSession } from "@/features/auth/useSession";
import { ApiError } from "@/lib/queryClient";
import { qk } from "@/lib/queryKeys";
import { signInSchema } from "@/lib/validation";

export default function SignIn() {
  const { data: session, error: sessionError } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const stateFrom = (location.state as { from?: string } | null)?.from;
  const inviteFrom = params.get("next");
  const from = stateFrom ?? (inviteFrom?.startsWith("/invite/") ? inviteFrom : undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const onSuccess = (s: Session) => {
    qc.setQueryData(qk.session, s);
    navigate(from ?? homeFor(s.role), { replace: true });
  };

  const passwordLogin = useMutation({ mutationFn: () => api.signInWithPassword(email, password), onSuccess });
  const google = useMutation({ mutationFn: () => api.signInWithGoogle() });
  const dev = useMutation({ mutationFn: (role: Role) => api.devSignIn!(role), onSuccess });

  if (session) return <Navigate to={from ?? homeFor(session.role)} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    passwordLogin.mutate();
  };

  const failure = [passwordLogin.error, google.error, dev.error, sessionError].find(Boolean);

  return (
    <AuthShell active="sign-in">
      <div className="auth-form-content">
        <div className="auth-form-heading">
          <h1>Welcome back</h1>
          <p>Sign in to manage your properties and tenants. Viewers can request a viewing without an account.</p>
        </div>

        <Button variant="glass" className="auth-secondary-button mt-6 w-full" loading={google.isPending} onClick={() => google.mutate()}>
          <svg viewBox="0 0 24 24" className="size-4.5" aria-hidden><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.8-5.5 3.8a6 6 0 1 1 0-12c1.9 0 3.2.8 3.9 1.5l2.7-2.6A9.9 9.9 0 0 0 12 2a10 10 0 1 0 0 20c5.8 0 9.6-4 9.6-9.8 0-.7-.1-1.2-.2-2z"/></svg>
          Continue with Google
        </Button>
        <div className="auth-divider"><span />or sign in with email<span /></div>

        <form onSubmit={submit} noValidate className="grid gap-4">
          <Field theme="auth" labelClassName="auth-label" label="Email" type="email" autoComplete="email" icon={<Mail size={17} aria-hidden />} value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} />
          <Field theme="auth" labelClassName="auth-label" label="Password" type="password" autoComplete="current-password" icon={<LockKeyhole size={17} aria-hidden />} value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErrors.password} />
          <p className="auth-forgot"><Link to={email.trim() ? `/forgot-password?email=${encodeURIComponent(email.trim())}` : "/forgot-password"}>Forgot your password?</Link></p>
          {failure instanceof ApiError && <p role="alert" className="auth-error">{failure.message}{failure.status === 403 && <> <Link to={`/sign-up?confirm=${encodeURIComponent(email)}`}>Enter your code</Link></>}</p>}
          <Turnstile action="sign-in" />
          <Button className="auth-primary-button" type="submit" loading={passwordLogin.isPending}>Sign In</Button>
        </form>

        <p className="auth-legal">
          By continuing with Google or signing in, you acknowledge the <Link to="/privacy">Privacy Policy</Link> and agree to the <Link to="/terms">Terms of Service</Link>.
        </p>

        {import.meta.env.DEV && api.devSignIn && (
          <div className="auth-dev-panel">
            <p>Development only: skip sign-in as a demo account. This is removed from production builds.</p>
            <div className="flex flex-wrap gap-2">
              {(["landlord", "tenant", "admin"] as Role[]).map((r) => <Button key={r} variant="ghost" size="sm" onClick={() => dev.mutate(r)}>{r}</Button>)}
            </div>
          </div>
        )}
      </div>
    </AuthShell>
  );
}

import { useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/cn";

const control =
  "w-full rounded-[10px] border border-white/10 bg-graphite-900/60 px-3.5 py-2.5 text-bone placeholder:text-graphite-400 " +
  "transition-colors focus:outline-none aria-[invalid=true]:border-danger/70";

type FieldCommon = { label: string; error?: string; hint?: string };
type InputFieldOptions = { icon?: ReactNode; labelClassName?: string; theme?: "default" | "auth" };

const authControl =
  "auth-input w-full rounded-[10px] border bg-white px-3.5 py-3 text-slate-900 placeholder:text-slate-400 " +
  "transition-colors focus:outline-none aria-[invalid=true]:border-rose-600";

export function Field({ label, error, hint, className, icon, labelClassName, theme = "default", ...rest }: FieldCommon & InputFieldOptions & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const note = error ?? hint;
  const isPassword = rest.type === "password";
  return (
    <div className={className}>
      <label htmlFor={id} className={cn("mb-1.5 block text-sm text-graphite-200", labelClassName)}>{label}</label>
      <div className="relative">
        {icon && <span className={cn("pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2", theme === "auth" ? "text-slate-500" : "text-graphite-300")}>{icon}</span>}
        <input
          id={id}
          aria-invalid={!!error}
          aria-describedby={note ? `${id}-note` : undefined}
          className={cn(theme === "auth" ? authControl : control, icon && "pl-11", isPassword && "pr-11")}
          {...rest}
          type={isPassword && passwordVisible ? "text" : rest.type}
        />
        {isPassword && (
          <button
            type="button"
            className={cn("absolute right-3 top-1/2 -translate-y-1/2 focus-visible:outline-2 focus-visible:outline-offset-2", theme === "auth" ? "text-slate-500 hover:text-slate-900 focus-visible:outline-rose-700" : "text-graphite-300 hover:text-bone focus-visible:outline-ember-400")}
            aria-label={passwordVisible ? "Hide password" : "Show password"}
            aria-pressed={passwordVisible}
            onClick={() => setPasswordVisible((visible) => !visible)}
          >
            {passwordVisible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
          </button>
        )}
      </div>
      {note && <p id={`${id}-note`} role={error ? "alert" : undefined} className={cn("mt-1.5 text-sm", theme === "auth" ? error ? "text-rose-700" : "text-slate-500" : error ? "text-danger" : "text-graphite-300")}>{note}</p>}
    </div>
  );
}

export function SelectField({ label, error, hint, className, children, ...rest }: FieldCommon & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm text-graphite-200">{label}</label>
      <select id={id} aria-invalid={!!error} className={cn(control, "appearance-none")} {...rest}>{children}</select>
      {note && <p role={error ? "alert" : undefined} className={cn("mt-1.5 text-sm", error ? "text-danger" : "text-graphite-300")}>{note}</p>}
    </div>
  );
}

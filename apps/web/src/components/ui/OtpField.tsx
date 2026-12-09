import { useEffect, useId, useRef, useState, type ClipboardEvent } from "react";
import { cn } from "@/lib/cn";

export type OtpStatus = "idle" | "checking" | "wrong" | "accepted";

interface OtpFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Called once when every digit is in. Typing, pasting and autofill all end up here. */
  onComplete?: (code: string) => void;
  status?: OtpStatus;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  hint?: string;
}

/**
 * A code box drawn as separate cells but backed by one real input, so autofill suggestions, paste,
 * backspace and screen readers all behave the way they do on any other field.
 */
export function OtpField({ label, value, onChange, onComplete, status = "idle", length = 6, disabled, autoFocus = true, hint }: OtpFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const sent = useRef("");
  const complete = useRef(onComplete);
  complete.current = onComplete;
  const canPaste = typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";

  const take = (raw: string) => onChange(raw.replace(/\D/g, "").slice(0, length));

  useEffect(() => {
    if (value.length < length) { sent.current = ""; return; }
    if (value !== sent.current && !disabled) { sent.current = value; complete.current?.(value); }
  }, [value, length, disabled]);

  // A wrong code shakes, then clears so the next attempt starts fresh.
  useEffect(() => {
    if (status !== "wrong") return;
    const timer = window.setTimeout(() => { onChange(""); input.current?.focus(); }, 700);
    return () => window.clearTimeout(timer);
  }, [status, onChange]);

  useEffect(() => { if (autoFocus && !disabled) input.current?.focus(); }, [autoFocus, disabled]);

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => { event.preventDefault(); take(event.clipboardData.getData("text")); };
  const pasteFromClipboard = async () => {
    try { take(await navigator.clipboard.readText()); } catch { /* permission refused: typing still works */ }
    input.current?.focus();
  };
  const active = Math.min(value.length, length - 1);

  return (
    <div className="otp" data-status={status}>
      <label htmlFor={id} className="otp-label">{label}</label>
      <div className="otp-cells" onClick={() => input.current?.focus()}>
        {Array.from({ length }, (_, i) => (
          <span key={i} className={cn("otp-cell", i < value.length && "is-filled", focused && !disabled && status === "idle" && i === active && "is-active")} aria-hidden>
            {value[i] ?? ""}
          </span>
        ))}
        <input
          ref={input} id={id} className="otp-input"
          value={value} disabled={disabled || status === "accepted"}
          inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={length * 2}
          aria-describedby={`${id}-note`} aria-invalid={status === "wrong"}
          onChange={(e) => take(e.target.value)} onPaste={onPaste}
          onFocus={(e) => { setFocused(true); const end = e.target.value.length; e.target.setSelectionRange(end, end); }}
          onBlur={() => setFocused(false)}
        />
      </div>
      <p id={`${id}-note`} className="otp-note" role="status" aria-live="polite">
        {status === "checking" ? "Checking the code…" : status === "wrong" ? "That code is not right." : status === "accepted" ? "Code accepted." : hint ?? ""}
      </p>
      {canPaste && value.length === 0 && status === "idle" && !disabled && (
        <button type="button" className="otp-paste" onClick={pasteFromClipboard}>Paste the code from your clipboard</button>
      )}
    </div>
  );
}

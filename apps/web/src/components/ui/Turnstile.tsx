import { useEffect, useRef } from "react";
import { captcha } from "@/lib/captcha";

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}
declare global { interface Window { turnstile?: TurnstileApi } }

let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { loading = null; reject(new Error("Turnstile did not load")); };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Cloudflare's bot check. It stays invisible unless Cloudflare wants more proof from this visitor.
 * With no site key (local development) it renders nothing and requests go out without a token.
 */
export function Turnstile({ action }: { action: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!captcha.siteKey || !box.current) return;
    let widget: string | undefined;
    let stopped = false;
    loadScript().then(() => {
      if (stopped || !box.current || !window.turnstile) return;
      widget = window.turnstile.render(box.current, {
        sitekey: captcha.siteKey, action, appearance: "interaction-only", size: "flexible", retry: "auto", "refresh-expired": "auto",
        callback: (value: string) => captcha.set(value),
        "expired-callback": () => captcha.set(null),
        "error-callback": () => captcha.set(null),
      });
    }).catch(() => { /* blocked or offline: the server decides whether a missing check matters */ });
    const stopListening = captcha.onConsumed(() => { if (widget && window.turnstile) window.turnstile.reset(widget); });
    return () => { stopped = true; stopListening(); captcha.set(null); if (widget && window.turnstile) window.turnstile.remove(widget); };
  }, [action]);
  return captcha.siteKey ? <div ref={box} className="min-h-0 empty:hidden" /> : null;
}

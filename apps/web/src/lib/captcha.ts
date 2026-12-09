/** Holds the latest Turnstile answer. A token works once, so reading it clears it and tells the widget to ask again. */
let token: string | null = null;
const listeners = new Set<() => void>();

export const captcha = {
  siteKey: import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined,
  set(value: string | null) { token = value; },
  take(): string | null {
    const value = token;
    token = null;
    if (value) listeners.forEach((listener) => listener());
    return value;
  },
  onConsumed(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

const KEY = "hp.device";

/** A random id kept on this phone. It lets the server tell two people on one shared mobile-network address apart. */
export function deviceId(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && /^[A-Za-z0-9-]{16,64}$/.test(saved)) return saved;
    const fresh = crypto.randomUUID();
    localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    return crypto.randomUUID();   // storage blocked: still unique for this page load
  }
}

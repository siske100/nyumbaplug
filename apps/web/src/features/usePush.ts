import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/features/auth/useSession";
import { hasBackend, supabase } from "@/lib/supabase";

const publicKey = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY as string | undefined;

function decodeKey(value: string) {
  const key = value.trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(key)) {
    throw new Error("The VAPID public key is invalid. Set VITE_WEB_PUSH_PUBLIC_KEY to the generated public key.");
  }
  const normalized = key.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  let binary: string;
  try {
    binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  } catch {
    throw new Error("The VAPID public key is invalid. Set VITE_WEB_PUSH_PUBLIC_KEY to the generated public key.");
  }
  const decoded = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (decoded.length !== 65 || decoded[0] !== 4) {
    throw new Error("The VAPID public key must be a 65-byte uncompressed P-256 key. Check VITE_WEB_PUSH_PUBLIC_KEY.");
  }
  return decoded;
}

function encodeKey(value: ArrayBuffer) {
  let binary = "";
  for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Browser pop-up notifications for this device: whether they can be used, whether they are on, and the switch. Shared by the bell and Settings. */
export function usePushNotifications() {
  const uid = useSession().data?.userId ?? "";
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const available = import.meta.env.PROD && hasBackend && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
    setSupported(available);
    if (!available || !uid) { setSubscribed(false); return; }
    void navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then(async (subscription) => {
        if (!subscription) { if (active) setSubscribed(false); return; }
        const { data, error } = await supabase.rpc("has_my_push_subscription", { p_endpoint: subscription.endpoint });
        if (error) throw error;
        if (active) setSubscribed(data === true);
      })
      .catch((error: unknown) => { if (active) setError(error instanceof Error ? error.message : "Could not check phone notification settings."); });
    return () => { active = false; };
  }, [uid]);

  const toggle = useCallback(async () => {
    setError("");
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const current = await registration.pushManager.getSubscription();
      if (current && subscribed) {
        const { error } = await supabase.rpc("delete_my_push_subscription", { p_endpoint: current.endpoint });
        if (error) throw error;
        await current.unsubscribe();
        setSubscribed(false);
        return;
      }
      if (!publicKey) throw new Error("Phone notifications are not configured yet.");
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") throw new Error(permission === "denied" ? "Notifications are blocked in your browser settings." : "Allow notifications to receive phone reminders.");
      let subscription = current;
      if (!subscription) {
        const applicationServerKey = decodeKey(publicKey);
        try {
          subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
        } catch (error) {
          if (error instanceof TypeError || (error instanceof DOMException && error.name === "InvalidAccessError")) {
            throw new Error("The VAPID public key is invalid. Check that VITE_WEB_PUSH_PUBLIC_KEY matches the generated key used by the push service.");
          }
          throw error;
        }
      }
      const p256dh = subscription.getKey("p256dh"), auth = subscription.getKey("auth");
      if (!p256dh || !auth) throw new Error("This browser did not provide the required notification keys.");
      const { error } = await supabase.rpc("save_push_subscription", { p_endpoint: subscription.endpoint, p_p256dh: encodeKey(p256dh), p_auth: encodeKey(auth) });
      if (error) {
        if (!current) await subscription.unsubscribe();
        throw error;
      }
      setSubscribed(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not update phone notification settings.");
    } finally {
      setBusy(false);
    }
  }, [subscribed]);

  return { supported, subscribed, busy, error, toggle, publicKey };
}

import { useEffect, useState } from "react";

/** Says so when the phone loses its connection, instead of letting buttons fail one by one. */
export function ConnectionNotice() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  if (online) return null;
  return <div className="hp-offline" role="status">You are offline. Anything you submit now will not go through until you reconnect.</div>;
}

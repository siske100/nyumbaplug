import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSession } from "@/features/auth/useSession";
import { usePushNotifications } from "@/features/usePush";
import { hasBackend, supabase } from "@/lib/supabase";

interface AppNotification { id: string; title: string; body: string; href: string; created_at: string; read_at: string | null }

export function NotificationsBell() {
  const uid = useSession().data?.userId ?? "";
  const navigate = useNavigate();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const { supported: pushSupported, subscribed, busy: pushBusy, error: pushError, toggle: togglePush, publicKey } = usePushNotifications();
  const rootRef = useRef<HTMLDivElement>(null);

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const inbox = useQuery({
    queryKey: ["app-notifications", uid],
    enabled: !!uid && hasBackend,
    queryFn: async () => {
      const { data, error } = await supabase.from("app_notifications")
        .select("id, title, body, href, created_at, read_at")
        .order("created_at", { ascending: false }).limit(25);
      if (error) throw error;
      return (data ?? []) as AppNotification[];
    },
    refetchInterval: 30_000,
  });
  const unread = inbox.data?.filter((item) => !item.read_at).length ?? 0;

  useEffect(() => {
    if (!uid || !hasBackend) return;
    const channel = supabase
      .channel(`app-notifications-${uid}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "app_notifications", filter: `user_id=eq.${uid}` }, () => {
        void client.invalidateQueries({ queryKey: ["app-notifications", uid] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [uid, client]);

  const markRead = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("app_notifications").update({ read_at: new Date().toISOString() }).eq("id", id).eq("user_id", uid);
      if (error) throw error;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["app-notifications", uid] }),
  });
  const markAllRead = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("app_notifications").update({ read_at: new Date().toISOString() }).eq("user_id", uid).is("read_at", null);
      if (error) throw error;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["app-notifications", uid] }),
  });

  return (
    <div className="relative" ref={rootRef}>
      <button type="button" className="dashboard-icon-button relative size-10 rounded-full" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
        <Bell className="size-5" aria-hidden />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid min-h-4 min-w-4 place-items-center rounded-full bg-[var(--hp-danger)] px-1 text-[10px] font-bold leading-none text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.section
            className="hp-popover absolute right-0 top-full z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] origin-top-right overflow-hidden"
            aria-label="Notifications"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="flex items-center justify-between border-b border-[var(--hp-line)] px-4 py-3">
              <h2 className="text-base font-bold">Notifications</h2>
              {unread > 0 && <button type="button" className="text-xs font-semibold text-[var(--hp-accent)] hover:underline" disabled={markAllRead.isPending} onClick={() => markAllRead.mutate()}>Mark all read</button>}
            </div>
            <div className="max-h-80 overflow-y-auto">
              {inbox.isPending && <p className="px-4 py-5 text-sm text-[var(--hp-text-3)]">Loading notifications...</p>}
              {inbox.error && <p role="alert" className="px-4 py-4 text-sm text-[var(--hp-danger)]">Could not load notifications.</p>}
              {!inbox.isPending && !inbox.error && inbox.data?.length === 0 && <p className="px-4 py-5 text-sm text-[var(--hp-text-3)]">No notifications yet.</p>}
              {inbox.data?.map((item) => <button key={item.id} type="button" className={`block w-full border-b border-[var(--hp-line)] px-4 py-3 text-left transition-colors hover:bg-[var(--hp-surface-sunken)] ${item.read_at ? "" : "bg-[var(--hp-accent-soft)]"}`} onClick={() => {
                if (!item.read_at) markRead.mutate(item.id);
                setOpen(false);
                navigate(item.href);
              }}>
                <span className="flex items-start gap-2"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${item.read_at ? "bg-transparent" : "bg-[var(--hp-accent)]"}`} />
                  <span className="min-w-0"><span className="block text-sm font-semibold">{item.title}</span><span className="mt-0.5 block text-sm text-[var(--hp-text-2)]">{item.body}</span><span className="mt-1 block text-xs text-[var(--hp-text-3)]">{new Date(item.created_at).toLocaleString()}</span></span>
                </span>
              </button>)}
            </div>
            <div className="border-t border-[var(--hp-line)] px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0"><p className="text-sm font-semibold">Phone pop-up notifications</p><p className="text-xs text-[var(--hp-text-3)]">{subscribed ? "Enabled on this device" : "Allow reminders to pop up on this device"}</p></div>
                <button type="button" disabled={!pushSupported || pushBusy || (!subscribed && !publicKey)} onClick={() => void togglePush()} className="hp-btn-primary shrink-0 rounded-lg px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50">
                  {pushBusy ? "Saving…" : subscribed ? "Turn off" : "Enable"}
                </button>
              </div>
              {!pushSupported && <p className="mt-2 text-xs text-[var(--hp-text-3)]">Phone pop-ups are unavailable in this browser.</p>}
              {!subscribed && !publicKey && <p className="mt-2 text-xs text-[var(--hp-text-3)]">Phone notifications are not configured yet.</p>}
              {pushError && <p role="alert" className="mt-2 text-xs text-[var(--hp-danger)]">{pushError}</p>}
              {pushSupported && <p className="mt-2 text-xs text-[var(--hp-text-3)]">On iPhone, add this website to your Home Screen first. Browser permission is required.</p>}
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}

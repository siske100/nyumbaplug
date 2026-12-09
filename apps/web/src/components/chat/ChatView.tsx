import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "@/api";
import type { ChatMessage, ChatThread, ChatTopic } from "@/api/types";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { useLive, useLiveMutation } from "@/features/live";
import { cn } from "@/lib/cn";

type Role = "landlord" | "tenant";

const TITLES: Record<"maintenance" | "complaint", { title: string; sub: Record<Role, string>; placeholder: Record<Role, string> }> = {
  maintenance: { title: "Maintenance", sub: { landlord: "Share updates with everyone at one property, or reply to a tenant.", tenant: "Get property-wide updates and discuss repairs with your landlord." }, placeholder: { landlord: "Reply about the maintenance update…", tenant: "Describe the repair or ask a question…" } },
  complaint: { title: "Complaints", sub: { landlord: "Review and reply to concerns raised by tenants.", tenant: "Raise a concern with your landlord. Replies stay in this complaint conversation." }, placeholder: { landlord: "Reply to the complaint…", tenant: "Tell your landlord what is wrong…" } },
};
const TOPIC_LABEL: Record<ChatTopic, string> = { maintenance: "Maintenance", complaint: "Complaint", notice: "Notice", general: "Message" };

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", hour12: false });
function dayLabel(iso: string) {
  const d = new Date(iso), t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-KE", { weekday: "short", day: "numeric", month: "short" });
}
const preview = (b: string | null) => (b ? b.replace(/\s+/g, " ").slice(0, 64) : "No messages yet");

/**
 * The maintenance and complaint pages show separate topic-specific conversations for each tenancy.
 */
export function ChatView({ role, topic }: { role: Role; topic: "maintenance" | "complaint" }) {
  const copy = TITLES[topic];
  const [params, setParams] = useSearchParams();
  const threads = useLive(role, `chat-threads-${topic}`, () => api.chat.threads(topic), { refetchInterval: 12_000 });
  const list = threads.data ?? [];
  const houses = role === "landlord" && topic === "maintenance" ? uniqueHouses(list) : [];
  const showTenantChat = role !== "landlord" || topic !== "maintenance";
  const wanted = params.get("t");
  // A tenant has one conversation and goes straight into it. A landlord picks a tenant from the list (or lands on the one in the link).
  const selectedId = wanted && list.some((t) => t.tenancyId === wanted) ? wanted : role === "tenant" ? list[0]?.tenancyId ?? null : null;
  const selected = list.find((t) => t.tenancyId === selectedId) ?? null;
  const open = (id: string | null) => setParams(id ? { t: id } : {}, { replace: false });

  return (
    <div className="grid min-w-0 gap-3">
      <PageHead title={copy.title} sub={copy.sub[role]} />
      <ErrorNote error={threads.error} />
      {houses.length > 0 && <PropertyMaintenanceBroadcast houses={houses} />}
      {showTenantChat && (threads.isPending ? <div className="skeleton h-64 rounded-lg" /> : list.length === 0 ? (
        <p className="rounded-lg border border-[var(--hp-border,#dbe6df)] p-4 text-sm text-graphite-300">
          {role === "tenant" ? "Your chat opens once your landlord adds you to a house." : "Your chats appear here once you have tenants in a house."}
        </p>
      ) : (
        <div className="chat-shell" data-open={selected ? "true" : "false"}>
          {role === "landlord" && <ThreadList threads={list} selectedId={selectedId} onOpen={open} />}
          {selected ? <Conversation key={`${selected.tenancyId}-${topic}`} role={role} thread={selected} topic={topic} onBack={role === "landlord" ? () => open(null) : undefined} />
            : <div className="chat-empty"><p>Choose a tenant to open the chat.</p></div>}
        </div>
      ))}
    </div>
  );
}

const uniqueHouses = (list: ChatThread[]) => [...new Map(list.map((t) => [t.houseId, t.houseTitle])).entries()].map(([id, title]) => ({ id, title }));

function PropertyMaintenanceBroadcast({ houses }: { houses: { id: string; title: string }[] }) {
  const [houseId, setHouseId] = useState(houses[0]?.id ?? "");
  const [body, setBody] = useState("");
  const [sent, setSent] = useState("");
  const broadcast = useLiveMutation("landlord", (input: { houseId: string; body: string }) => api.chat.postMaintenance(input.houseId, input.body));
  const selectedHouse = houses.find((house) => house.id === houseId);

  return (
    <form className="chat-broadcast" onSubmit={(event) => {
      event.preventDefault();
      const message = body.trim();
      if (!houseId || !message || broadcast.isPending) return;
      setSent("");
      broadcast.mutate({ houseId, body: message }, {
        onSuccess: (count) => {
          setBody("");
          setSent(`Update sent to ${count} tenant${count === 1 ? "" : "s"} at ${selectedHouse?.title ?? "this property"}.`);
        },
      });
    }}>
      <div>
        <h2 className="text-base font-bold text-[var(--hp-text)]">Property-wide maintenance update</h2>
        <p className="mt-1 text-sm text-[var(--hp-text-2)]">Choose one property to share an update with all its active tenants.</p>
      </div>
      <label className="chat-broadcast-field">
        <span>Property</span>
        <select value={houseId} onChange={(event) => setHouseId(event.target.value)}>
          {houses.map((house) => <option key={house.id} value={house.id}>{house.title}</option>)}
        </select>
      </label>
      <textarea value={body} rows={3} maxLength={2000} onChange={(event) => setBody(event.target.value)} placeholder="Share a maintenance update for this property…" aria-label="Property maintenance update" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ErrorNote error={broadcast.error} />
        {sent && <p role="status" className="chat-note">{sent}</p>}
        <button type="submit" disabled={!body.trim() || broadcast.isPending}>{broadcast.isPending ? "Sending…" : "Send to property"}</button>
      </div>
    </form>
  );
}

function ThreadList({ threads, selectedId, onOpen }: { threads: ChatThread[]; selectedId: string | null; onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => threads.filter((t) => `${t.tenantName} ${t.unit} ${t.houseTitle}`.toLowerCase().includes(q.trim().toLowerCase())), [threads, q]);
  return (
    <aside className="chat-list" aria-label="Tenant chats">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tenants" aria-label="Search tenants" className="chat-search" />
      <ul>
        {shown.map((t) => (
          <li key={t.tenancyId}>
            <button type="button" onClick={() => onOpen(t.tenancyId)} data-active={t.tenancyId === selectedId} className="chat-row">
              <span className="chat-row-top"><strong>{t.tenantName}</strong>{t.lastAt && <time>{dayLabel(t.lastAt) === "Today" ? time(t.lastAt) : dayLabel(t.lastAt)}</time>}</span>
              <span className="chat-row-sub">{t.houseTitle}{t.unit ? ` · ${t.unit}` : ""}</span>
              <span className="chat-row-last"><span>{t.lastTopic ? `${TOPIC_LABEL[t.lastTopic]}: ` : ""}{preview(t.lastBody)}</span>{t.unread > 0 && <b>{t.unread}</b>}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="chat-none">No tenant matches.</li>}
      </ul>
    </aside>
  );
}

function Conversation({ role, thread, topic, onBack }: { role: Role; thread: ChatThread; topic: "maintenance" | "complaint"; onBack?: () => void }) {
  const [draft, setDraft] = useState("");
  const [sentNote, setSentNote] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);

  const messages = useLive(role, `chat-${thread.tenancyId}-${topic}`, () => api.chat.messages(thread.tenancyId, topic), { refetchInterval: 5_000 });
  const all = messages.data ?? [];
  const shown = useMemo(() => all.filter((message) => message.topic === topic), [all, topic]);

  const send = useLiveMutation(role, (body: string) => api.chat.send(thread.tenancyId, topic, body));
  const markRead = useLiveMutation(role, () => api.chat.markRead(thread.tenancyId, topic));
  const unreadFromOther = all.some((m) => !m.mine && !m.read);
  useEffect(() => { if (unreadFromOther && !markRead.isPending) markRead.mutate(undefined); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [unreadFromOther, all.length]);

  useEffect(() => { if (stickToEnd.current) bottom.current?.scrollIntoView({ block: "end" }); }, [shown.length]);
  const onScroll = () => { const el = scroller.current; if (el) stickToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };

  const submit = () => {
    const body = draft.trim();
    if (!body || send.isPending) return;
    stickToEnd.current = true;
    send.mutate(body, { onSuccess: () => { setDraft(""); setSentNote("Message sent."); } });
  };

  let lastDay = "";
  return (
    <section className="chat-pane" aria-label={`Chat with ${role === "landlord" ? thread.tenantName : "your landlord"}`}>
      <header className="chat-head">
        {onBack && <button type="button" onClick={onBack} className="chat-back">Back</button>}
        <div className="min-w-0">
          <h2 className="truncate">{role === "landlord" ? thread.tenantName : "Your landlord"}</h2>
          <p className="truncate">{thread.houseTitle}{thread.unit ? ` · ${thread.unit}` : ""}</p>
        </div>
      </header>

      <div ref={scroller} onScroll={onScroll} className="chat-scroll" aria-live="polite">
        {messages.isPending ? <p className="chat-none">Loading…</p> : shown.length === 0 ? (
          <p className="chat-none">No {TOPIC_LABEL[topic].toLowerCase()} messages yet.</p>
        ) : shown.map((m) => {
          const day = dayLabel(m.at); const showDay = day !== lastDay; lastDay = day;
          return (
            <div key={m.id} className="contents">
              {showDay && <p className="chat-day"><span>{day}</span></p>}
              <Bubble m={m} showTopic={false} />
            </div>
          );
        })}
        <div ref={bottom} />
      </div>

      <form className="chat-compose" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className="chat-compose-row">
            <textarea value={draft} rows={1} maxLength={2000} onChange={(e) => setDraft(e.target.value)} placeholder={TITLES[topic].placeholder[role]} aria-label="Message"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }} />
            <button type="submit" disabled={!draft.trim() || send.isPending}>{send.isPending ? "Sending…" : "Send"}</button>
          </div>
          {sentNote && <p className="chat-note">{sentNote}</p>}
          <ErrorNote error={send.error} />
      </form>
    </section>
  );
}

function Bubble({ m, showTopic }: { m: ChatMessage; showTopic: boolean }) {
  return (
    <div className={cn("chat-bubble", m.mine ? "chat-mine" : "chat-theirs")} data-topic={m.topic}>
      {(showTopic || m.broadcast) && <span className="chat-tag">{TOPIC_LABEL[m.topic]}{m.broadcast ? " · whole property" : ""}</span>}
      <p>{m.body}</p>
      <span className="chat-meta">{time(m.at)}{m.mine && (m.read ? " · Seen" : "")}</span>
    </div>
  );
}

import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "@/api";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/PageHead";
import { useLive, useLiveMutation } from "@/features/live";
import { fmtDate } from "@/lib/format";
import type { SupportMessage } from "@/api/types";

type Scope = "landlord" | "admin";

function Message({ message }: { message: SupportMessage }) {
  const isAdmin = message.authorRole === "admin";
  return (
    <article className={`grid gap-1 rounded-xl p-3 ${isAdmin ? "bg-emerald-50" : "bg-slate-50"}`}>
      <header className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        <strong className="text-slate-700">{message.authorName}</strong>
        <span>{fmtDate(message.createdAt)}</span>
        {message.source === "telegram" && <span>Telegram</span>}
      </header>
      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{message.body}</p>
    </article>
  );
}

export function SupportConversation({ scope, requestId }: { scope: Scope; requestId: string }) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const messages = useLive(scope, `support-thread:${requestId}`, () =>
    scope === "admin" ? api.admin.supportMessages(requestId) : api.support.messages(requestId),
  { enabled: expanded, refetchInterval: expanded ? 60_000 : false });
  const reply = useLiveMutation(scope, (body: string) =>
    scope === "admin" ? api.admin.replyToSupportRequest(requestId, body) : api.support.reply(requestId, body));

  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || body.length > 5000) return;
    reply.mutate(body, { onSuccess: () => setDraft("") });
  };

  return (
    <section className="grid gap-3">
      <Button type="button" variant="glass" size="sm" onClick={() => setExpanded((value) => !value)}>
        {expanded ? "Hide conversation" : "View conversation"}
      </Button>
      {expanded && (
        <div className="grid gap-3">
          <ErrorNote error={messages.error} />
          {messages.isPending && <div className="skeleton h-20" />}
          {messages.data?.map((message) => <Message key={message.id} message={message} />)}
          <form className="grid gap-2" onSubmit={send}>
            <label htmlFor={`support-message-${requestId}`} className="text-sm font-semibold text-slate-700">
              {scope === "admin" ? "Reply to conversation" : "Send a reply"}
            </label>
            <textarea
              id={`support-message-${requestId}`}
              rows={3}
              maxLength={5000}
              required
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ErrorNote error={reply.error} />
              <Button type="submit" size="sm" loading={reply.isPending} disabled={!draft.trim() || draft.trim().length > 5000}>
                Send reply
              </Button>
            </div>
            {reply.isSuccess && <p role="status" className="text-xs font-medium text-emerald-700">Reply added to this conversation.</p>}
          </form>
        </div>
      )}
    </section>
  );
}

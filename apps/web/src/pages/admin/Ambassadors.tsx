import { useState } from "react";
import { api } from "@/api";
import type { AdminAmbassador, AdminStatement } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Field } from "@/components/ui/Field";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { Stats } from "@/components/ui/Stats";
import { useAmbassadorAction, useAmbassadors, useAmbassadorStatements } from "@/features/admin/hooks";
import { fmtDate, formatKes } from "@/lib/format";

type Kind = "verify" | "return" | "suspend" | "terminate" | "void" | "paid";
const NEEDS_NOTE: Record<Kind, string> = {
  verify: "Note (optional): how did you check them?", return: "What should they fix?", suspend: "Why are you suspending them?",
  terminate: "Why is this ending?", void: "Why is this statement being voided?", paid: "The full M-Pesa reference",
};
const monthLabel = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-KE", { month: "long", year: "numeric" });
const lastMonths = () => Array.from({ length: 12 }, (_, i) => { const n = new Date(); const d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 1 - i, 1)); return d.toISOString().slice(0, 10); });
const tone = (s: AdminAmbassador["status"]) => (s === "active" ? "ok" : s === "suspended" || s === "terminated" ? "danger" : "ember");

export default function Ambassadors() {
  const amb = useAmbassadors();
  const stm = useAmbassadorStatements();
  const act = useAmbassadorAction();
  const [box, setBox] = useState<{ id: string; kind: Kind } | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const [docs, setDocs] = useState<{ id: string; front: string; back: string } | null>(null);
  const [issued, setIssued] = useState<{ id: string; code: string } | null>(null);
  const [month, setMonth] = useState(lastMonths()[0]!);
  const [prepared, setPrepared] = useState<number | null>(null);

  const list = amb.data ?? [];
  const waiting = list.filter((a) => (a.status === "applied" && a.submittedAt) || a.status === "verified");
  const open = (id: string, kind: Kind) => { setBox({ id, kind }); setText(""); setProblem(undefined); };
  const close = () => { setBox(null); setText(""); setProblem(undefined); };
  const run = (fn: () => Promise<unknown>, after?: () => void) => act.mutate({ run: fn }, { onSuccess: () => { close(); after?.(); } });
  const confirm = (id: string) => {
    if (!box) return;
    const t = text.trim();
    if (box.kind !== "verify" && t.length < 5) return setProblem("Write a short reason or reference. It is logged with your name.");
    const a = api.admin;
    const fn = box.kind === "verify" ? () => a.verifyAmbassador(id, t) : box.kind === "return" ? () => a.returnApplication(id, t)
      : box.kind === "suspend" ? () => a.suspendAmbassador(id, t) : box.kind === "terminate" ? () => a.terminateAmbassador(id, t)
      : box.kind === "void" ? () => a.voidStatement(id, t) : () => a.markStatementPaid(id, t);
    run(fn);
  };
  const authorize = (id: string) => act.mutate({ run: async () => { const code = await api.admin.authorizeAmbassador(id); setIssued({ id, code }); } });
  const viewDocs = async (a: AdminAmbassador) => {
    if (!a.idFrontPath || !a.idBackPath) return;
    const [front, back] = await Promise.all([api.admin.kycFileUrl(a.idFrontPath), api.admin.kycFileUrl(a.idBackPath)]);
    setDocs({ id: a.id, front, back });
  };

  const NoteBox = ({ id }: { id: string }) => box?.id === id ? (
    <div className="grid gap-3 rounded-xl border border-white/10 bg-white/4 p-4">
      <Field label={NEEDS_NOTE[box.kind]} value={text} onChange={(e) => setText(e.target.value)} error={problem} />
      <div className="flex gap-2"><Button loading={act.isPending} onClick={() => confirm(id)}>Confirm</Button><Button variant="ghost" onClick={close}>Cancel</Button></div>
    </div>
  ) : null;

  const statementActions = (s: AdminStatement) => (
    <div className="flex flex-wrap items-center gap-2">
      {s.status === "prepared" && <Button size="sm" loading={act.isPending} onClick={() => run(() => api.admin.approveStatement(s.id))}>Approve</Button>}
      {s.status === "approved" && <Button size="sm" onClick={() => open(s.id, "paid")}>Record M-Pesa payment</Button>}
      {(s.status === "prepared" || s.status === "approved") && <Button size="sm" variant="ghost" onClick={() => open(s.id, "void")}>Void</Button>}
    </div>
  );

  return (
    <div className="grid gap-4">
      <PageHead title="Ambassadors" sub="Verify people, authorize them, and pay their monthly commission. Every step is logged with your name." />
      <ErrorNote error={amb.error ?? stm.error ?? act.error} />
      <Stats loading={amb.isPending} items={[
        { label: "Need you", value: String(waiting.length), tone: waiting.length ? "warn" : undefined },
        { label: "Active", value: String(list.filter((a) => a.status === "active").length) },
        { label: "Unpaid commission", value: formatKes(list.reduce((n, a) => n + a.accruedKes, 0)) },
        { label: "Paid out", value: formatKes(list.reduce((n, a) => n + a.paidKes, 0)), tone: "ok" },
      ]} />

      <Panel className="divide-y divide-white/8">
        <h2 className="p-5 text-xl">People</h2>
        {!amb.isPending && list.length === 0 && <p className="p-5 pt-0 text-graphite-300">No one has signed up as an ambassador yet.</p>}
        {list.map((a) => (
          <div key={a.id} className="grid gap-3 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-lg font-medium">{a.name || a.email}</p>
                <p className="text-sm text-graphite-300">{a.email}{a.phone ? ` · ${a.phone}` : ""}{a.area ? ` · ${a.area}` : ""}</p>
                {a.nationalId && <p className="text-sm text-graphite-300">ID {a.nationalId} · KRA {a.kraPin} · pays to {a.payoutPhone}</p>}
                {a.status === "active" && <p className="text-sm text-graphite-300">Code {a.code} · {a.referrals} referrals · {a.activeClients} active · {formatKes(a.accruedKes)} unpaid</p>}
                {a.suspendedReason && <p className="text-sm text-graphite-400">Reason: {a.suspendedReason}</p>}
                {a.payoutHoldUntil && new Date(a.payoutHoldUntil).getTime() > Date.now() && <p className="text-sm text-ember-300">Payout number changed. Payouts wait until {fmtDate(a.payoutHoldUntil)}.</p>}
                {issued?.id === a.id && <p role="status" className="mt-1 text-ok">Authorized. Their code is {issued.code}.</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone={tone(a.status)}>{a.status === "applied" && !a.submittedAt ? "not submitted" : a.status}</Chip>
                {a.status === "applied" && a.submittedAt && <>
                  <Button variant="glass" size="sm" onClick={() => void viewDocs(a)}>View ID</Button>
                  <Button size="sm" onClick={() => open(a.id, "verify")}>Verify</Button>
                  <Button variant="ghost" size="sm" onClick={() => open(a.id, "return")}>Send back</Button>
                </>}
                {a.status === "verified" && <Button size="sm" loading={act.isPending} onClick={() => authorize(a.id)}>Authorize</Button>}
                {a.status === "active" && <Button variant="ghost" size="sm" onClick={() => open(a.id, "suspend")}>Suspend</Button>}
                {a.status === "suspended" && <Button size="sm" onClick={() => run(() => api.admin.reinstateAmbassador(a.id))}>Reinstate</Button>}
                {a.status !== "terminated" && a.status !== "applied" && <Button variant="ghost" size="sm" onClick={() => open(a.id, "terminate")}>End</Button>}
              </div>
            </div>
            {docs?.id === a.id && <p className="text-sm"><a className="text-ember-300 underline" href={docs.front} target="_blank" rel="noreferrer">ID front</a> · <a className="text-ember-300 underline" href={docs.back} target="_blank" rel="noreferrer">ID back</a> (links expire in a minute)</p>}
            <NoteBox id={a.id} />
          </div>
        ))}
      </Panel>

      <Panel className="grid gap-4 p-5 sm:p-6">
        <h2 className="text-xl">Monthly statements</h2>
        <p className="text-sm text-graphite-300">Statements are made automatically on the 1st. You can also prepare them here for a finished month. Approve each one, send the M-Pesa payment yourself, then record the reference.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">Month<select className="rounded-lg border border-white/15 bg-transparent px-3 py-2" value={month} onChange={(e) => setMonth(e.target.value)}>{lastMonths().map((m) => <option key={m} value={m} className="text-black">{monthLabel(m)}</option>)}</select></label>
          <Button loading={act.isPending} onClick={() => act.mutate({ run: async () => { setPrepared(await api.admin.prepareStatements(month)); } })}>Prepare statements</Button>
          {prepared !== null && <span role="status" className="text-sm text-graphite-300">{prepared === 0 ? "Nothing new to prepare." : `${prepared} statement(s) prepared.`}</span>}
        </div>
        <ul className="divide-y divide-white/8">
          {stm.data?.length === 0 && <li className="py-3 text-graphite-300">No statements yet.</li>}
          {stm.data?.filter((s) => s.status !== "void").map((s) => (
            <li key={s.id} className="grid gap-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{s.name} · {monthLabel(s.month)} · {s.entries} payments · {s.payoutPhone ?? s.currentPayoutPhone ?? "no number"}{s.mpesaRef ? ` · ${s.mpesaRef}` : ""}</span>
                <span className="flex items-center gap-2">{formatKes(s.amount)}<Chip tone={s.status === "paid" ? "ok" : undefined}>{s.status}</Chip></span>
              </div>
              {s.status === "prepared" && s.payoutHoldUntil && new Date(s.payoutHoldUntil).getTime() > Date.now() && <p className="text-sm text-ember-300">Number changed recently. You cannot approve before {fmtDate(s.payoutHoldUntil)}.</p>}
              {statementActions(s)}
              <NoteBox id={s.id} />
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

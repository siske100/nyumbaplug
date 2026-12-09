import { useState } from "react";
import type { RiskAction, RiskFlag } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Field } from "@/components/ui/Field";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { Stats } from "@/components/ui/Stats";
import { useReviewRiskFlag, useRiskFlags } from "@/features/admin/hooks";
import { fmtDate } from "@/lib/format";

const KINDS: Record<string, string> = {
  trial_reuse: "Repeat free trial attempt",
  duplicate_identity: "Same ID or KRA PIN on two accounts",
};
const kindLabel = (k: string) => KINDS[k] ?? k.replace(/_/g, " ");
const MATCHED: Record<string, string> = { national_id: "national ID", kra_pin: "KRA PIN", phone: "phone number" };

function severityTone(s: RiskFlag["severity"]) { return s === "high" ? "danger" : s === "medium" ? "ember" : "neutral"; }
function statusChip(s: RiskFlag["status"]) {
  if (s === "suspended") return <Chip tone="danger">Suspended</Chip>;
  if (s === "monitoring") return <Chip tone="ember">Monitoring</Chip>;
  if (s === "dismissed") return <Chip>Dismissed</Chip>;
  return <Chip tone="danger">Open</Chip>;
}

export default function Risk() {
  const { data, isPending, error } = useRiskFlags();
  const review = useReviewRiskFlag();
  const [open, setOpen] = useState<{ id: string; action: RiskAction } | null>(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string>();
  const [showClosed, setShowClosed] = useState(false);

  const all = data ?? [];
  const count = (s: RiskFlag["status"]) => all.filter((f) => f.status === s).length;
  const list = all.filter((f) => showClosed || f.status === "open" || f.status === "monitoring");
  const close = () => { setOpen(null); setNote(""); setProblem(undefined); };
  const begin = (id: string, action: RiskAction) => { setOpen({ id, action }); setNote(""); setProblem(undefined); };
  const confirm = (f: RiskFlag) => {
    if (!open) return;
    if (note.trim().length < 5) return setProblem("Write a short reason. It is logged with your name.");
    review.mutate({ id: f.id, action: open.action, note: note.trim() }, { onSuccess: close });
  };

  return (
    <div className="grid gap-4">
      <PageHead title="Risk" sub="Signals the system raised about accounts. Monitor, suspend or dismiss each one, always with a reason. Nothing here can be deleted." />
      <ErrorNote error={error ?? review.error} />
      <Stats loading={isPending} items={[
        { label: "Open", value: String(count("open")), tone: count("open") > 0 ? "warn" : undefined },
        { label: "Monitoring", value: String(count("monitoring")) },
        { label: "High severity", value: String(all.filter((f) => f.severity === "high" && (f.status === "open" || f.status === "monitoring")).length), tone: "warn" },
        { label: "Closed", value: String(count("dismissed") + count("suspended")) },
      ]} />
      <div><Button variant="ghost" size="sm" onClick={() => setShowClosed((v) => !v)}>{showClosed ? "Hide closed flags" : "Show closed flags"}</Button></div>
      <Panel className="divide-y divide-white/8">
        {!isPending && list.length === 0 && <p className="p-5 text-graphite-300">Nothing needs attention.</p>}
        {list.map((f) => (
          <div key={f.id} className="grid gap-3 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-lg font-medium">{kindLabel(f.kind)}</p>
                <p className="text-sm text-graphite-300">
                  {f.subjectName ?? "Unknown account"}{f.subjectEmail ? ` · ${f.subjectEmail}` : ""}
                  {f.relatedName ? ` · linked to ${f.relatedName}` : ""}
                </p>
                {f.matched.length > 0 && <p className="text-sm text-graphite-300">Matched on: {f.matched.map((m) => MATCHED[m] ?? m).join(", ")}</p>}
                {f.note && <p className="mt-1 text-sm text-graphite-400">Last note: {f.note}</p>}
                <p className="mt-1 text-xs text-graphite-400">Raised {fmtDate(f.at)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone={severityTone(f.severity)}>{f.severity}</Chip>
                {statusChip(f.status)}
                {(f.status === "open" || f.status === "monitoring") && <>
                  {f.status === "open" && <Button variant="glass" size="sm" onClick={() => begin(f.id, "monitor")}>Monitor</Button>}
                  {f.subjectKind === "landlord" && <Button size="sm" onClick={() => begin(f.id, "suspend")}>Suspend</Button>}
                  <Button variant="ghost" size="sm" onClick={() => begin(f.id, "dismiss")}>Dismiss</Button>
                </>}
                {f.status === "dismissed" && <Button variant="ghost" size="sm" onClick={() => begin(f.id, "reopen")}>Reopen</Button>}
              </div>
            </div>
            {open?.id === f.id && (
              <div className="grid gap-3 rounded-xl border border-white/10 bg-white/4 p-4">
                <p className="text-sm text-graphite-300">
                  {open.action === "suspend" ? "Suspending hides their houses, blocks new viewings and pauses their tenants' access."
                    : open.action === "monitor" ? "The flag stays on this page until you dismiss or act on it."
                    : open.action === "dismiss" ? "Use this when you have checked and it is nothing to worry about." : "The flag returns to the open list."}
                </p>
                <Field label="Reason" value={note} onChange={(e) => setNote(e.target.value)} error={problem} />
                <div className="flex gap-2">
                  <Button loading={review.isPending} onClick={() => confirm(f)}>Confirm {open.action}</Button>
                  <Button variant="ghost" onClick={close}>Cancel</Button>
                </div>
              </div>
            )}
          </div>
        ))}
      </Panel>
    </div>
  );
}

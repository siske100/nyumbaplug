import { api } from "@/api";
import { Item, ItemLi, Stagger, StaggerList } from "@/components/dash/motion";
import { Empty, Section } from "@/components/dash/Section";
import { Chip } from "@/components/ui/Chip";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { useLive } from "@/features/live";
import { fmtDate } from "@/lib/format";
import { STAGE_LABEL } from "./format";

const tone = (stage: string) => (stage === "paying" ? "ok" : stage === "lapsed" || stage === "trial_ended" ? "ember" : "neutral");

export default function Referrals() {
  const q = useLive("ambassador", "referrals", () => api.ambassador.referrals());
  const rows = q.data ?? [];
  const paying = rows.filter((r) => r.stage === "paying").length;
  const trial = rows.filter((r) => r.stage === "trial").length;
  return (
    <Stagger className="grid gap-4" gap={0.07}>
      <PageHead eyebrow="Ambassador" title="Referrals" sub="Landlords who signed up with your code. Names are shortened to protect their privacy." />
      <ErrorNote error={q.error} />
      <Item>
        <Section eyebrow={rows.length ? `${rows.length} ${rows.length === 1 ? "landlord" : "landlords"} · ${paying} paying · ${trial} on trial` : "Your network"} title="Everyone you referred">
          {q.isPending && <div className="skeleton h-24" />}
          {!q.isPending && rows.length === 0 && <Empty>No one has signed up with your code yet. Share your link from the Overview page.</Empty>}
          <StaggerList className="divide-y divide-[var(--hp-line)]">
            {rows.map((r, i) => (
              <ItemLi key={`${r.name}-${r.since}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="dashboard-avatar grid size-10 place-items-center rounded-full text-sm font-bold">{r.name.trim().charAt(0).toUpperCase() || "?"}</span>
                  <div><p className="font-semibold">{r.name}</p><p className="text-sm text-[var(--hp-text-3)]">Joined {fmtDate(r.since)} · {r.plan} plan</p></div>
                </div>
                <Chip tone={tone(r.stage)}>{STAGE_LABEL[r.stage] ?? r.stage}</Chip>
              </ItemLi>
            ))}
          </StaggerList>
        </Section>
      </Item>
    </Stagger>
  );
}

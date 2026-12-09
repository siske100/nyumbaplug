import { api } from "@/api";
import { Button } from "@/components/ui/Button";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useLive, useLiveMutation } from "@/features/live";
import { fmtDate } from "@/lib/format";

export default function ManagementNotices() {
  const notices = useLive("landlord", "management-notices", () => api.landlord.managementNotices());
  const markRead = useLiveMutation("landlord", (id: string) => api.landlord.markManagementNoticeRead(id));

  return (
    <div className="grid gap-4">
      <PageHead title="Platform updates" sub="Updates and announcements from the HousePlug management team." />
      <ErrorNote error={notices.error ?? markRead.error} />
      {notices.data?.length === 0 && <Panel className="p-5 text-sm text-graphite-300">You have no platform updates yet.</Panel>}
      <div className="grid gap-3">
        {notices.data?.map((notice) => (
          <Panel key={notice.id} className="grid gap-3 p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-slate-900">{notice.title}</h2>
                  <p className="text-xs text-slate-500">{fmtDate(notice.at)}{notice.readAt ? " · Read" : " · Unread"}</p>
                </div>
              </div>
              {!notice.readAt && <Button size="sm" variant="glass" loading={markRead.isPending} onClick={() => markRead.mutate(notice.id)}>Mark read</Button>}
            </div>
            <p className="whitespace-pre-wrap text-sm text-slate-700">{notice.body}</p>
          </Panel>
        ))}
      </div>
    </div>
  );
}

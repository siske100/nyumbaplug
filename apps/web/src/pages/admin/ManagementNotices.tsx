import { useState } from "react";
import { api } from "@/api";
import { Button } from "@/components/ui/Button";
import { Field, SelectField } from "@/components/ui/Field";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useAdminLandlords } from "@/features/admin/hooks";
import { useLiveMutation } from "@/features/live";

export default function ManagementNotices() {
  const landlords = useAdminLandlords();
  const send = useLiveMutation("admin", (input: { landlordId: string | null; title: string; body: string }) =>
    api.admin.sendManagementNotice(input.landlordId, input.title, input.body));
  const [target, setTarget] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sentCount, setSentCount] = useState<number | null>(null);

  const submit = () => {
    setSentCount(null);
    send.mutate({ landlordId: target || null, title: title.trim(), body: body.trim() }, {
      onSuccess: (count) => { setSentCount(count); setTitle(""); setBody(""); },
    });
  };

  return (
    <div className="grid gap-4">
      <PageHead title="Management notices" sub="Send platform updates to every landlord or to one selected landlord." />
      <ErrorNote error={landlords.error ?? send.error} />
      <Panel className="grid gap-4 p-5 sm:p-6">
        <SelectField label="Recipients" value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">All landlords</option>
          {landlords.data?.map((landlord) => <option key={landlord.id} value={landlord.id}>{landlord.name} · {landlord.email}</option>)}
        </SelectField>
        <Field label="Title" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
        <div>
          <label htmlFor="management-notice-body" className="mb-1.5 block text-sm text-graphite-200">Message</label>
          <textarea id="management-notice-body" rows={5} maxLength={320} value={body} onChange={(event) => setBody(event.target.value)}
            className="w-full border border-white/10 bg-graphite-900/60 px-3.5 py-2.5 focus:border-ember-400/70 focus:outline-none" />
          <p className="mt-1 text-right text-xs text-graphite-400">{body.length}/320</p>
        </div>
        <div>
          <Button loading={send.isPending} disabled={!title.trim() || !body.trim() || landlords.isPending} onClick={submit}>Send notice</Button>
        </div>
        {sentCount !== null && <p role="status" className="text-sm text-ok">Notice sent to {sentCount} landlord{sentCount === 1 ? "" : "s"}.</p>}
      </Panel>
    </div>
  );
}

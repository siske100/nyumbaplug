import { Link } from "react-router-dom";
import { api } from "@/api";
import { ToLet } from "@/components/motion/Doodles";
import { ErrorNote, PageHead } from "@/components/ui/PageHead";
import { Panel } from "@/components/ui/Panel";
import { useLive } from "@/features/live";

export default function Documents() {
  const tenants = useLive("landlord", "tenants", () => api.landlord.tenants());
  const current = (tenants.data ?? []).filter((tenant) => tenant.status !== "ended");

  return (
    <div className="grid gap-4">
      <PageHead title="Documents" sub="Upload tenancy agreements from a tenant profile. Tenants can download uploaded agreements from their Documents page." />
      <ErrorNote error={tenants.error} />
      {current.length === 0 && <Panel className="p-5"><ToLet title={tenants.isPending ? "Loading tenants" : "No active tenancies"} /></Panel>}
      <div className="grid gap-3">
        {current.map((tenant) => (
          <Panel key={tenant.id} className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="min-w-0">
                <h2 className="font-semibold text-slate-900">{tenant.name}</h2>
                <p className="truncate text-sm text-slate-500">{tenant.houseTitle}, unit {tenant.unit}. {tenant.agreementPath ? "Agreement uploaded" : "No agreement uploaded"}</p>
              </div>
            </div>
            <Link to={`/landlord/tenants/${tenant.id}`} className="text-sm font-semibold text-emerald-800 hover:underline">
              {tenant.agreementPath ? "Manage agreement" : "Upload agreement"}
            </Link>
          </Panel>
        ))}
      </div>
    </div>
  );
}

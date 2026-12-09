import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { startDemo, type DemoRole } from "@/api/demo";
import { Ambient } from "@/components/layout/Ambient";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";

/** A safe place to look around. Nothing here is real, nothing is saved, and nobody is contacted. */
export default function Demo() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const start = (role: DemoRole) => {
    qc.clear();
    startDemo(role);
    navigate(role === "ambassador" ? "/ambassador" : "/landlord", { replace: true });
  };
  return (
    <div className="grid min-h-[100dvh] place-items-center px-4 py-10">
      <Ambient />
      <Panel tone="hero" className="w-full max-w-lg p-7 sm:p-9">
        <h1 className="text-3xl">Choose a demo account</h1>
        <p className="mt-2 text-graphite-300">Explore with sample data. No sign-up is needed, and nothing is saved or sent.</p>
        <ul className="mt-4 grid list-disc gap-1 pl-5 text-graphite-300">
          <li>Landlord: properties, tenants, payments and reminders.</li>
          <li>Local Ambassador: referrals, earnings, statements and account.</li>
        </ul>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Button magnetic onClick={() => start("landlord")}>Try landlord demo</Button>
          <Button variant="glass" onClick={() => start("ambassador")}>Try ambassador demo</Button>
        </div>
        <div className="mt-4 flex flex-wrap gap-3 text-sm">
          <Link to="/sign-up" className="text-ember-300 underline underline-offset-2">Create a landlord account</Link>
          <Link to="/ambassadors" className="text-ember-300 underline underline-offset-2">Apply as a local ambassador</Link>
        </div>
      </Panel>
    </div>
  );
}

import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { demoRole, endDemo } from "@/api/demo";

export function DemoBanner() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const role = demoRole();
  const exit = () => { endDemo(); qc.clear(); navigate("/", { replace: true }); };
  return (
    <div role="status" className="relative z-50 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-ember-500 px-4 py-2 text-center text-sm font-medium text-black">
      <span>Demo account: sample {role === "ambassador" ? "ambassador" : "landlord"} data only. Nothing is saved or sent.</span>
      <span className="flex gap-3"><Link to={role === "ambassador" ? "/ambassadors" : "/sign-up"} onClick={endDemo} className="underline">Create a real account</Link><button type="button" onClick={exit} className="underline">Exit demo</button></span>
    </div>
  );
}

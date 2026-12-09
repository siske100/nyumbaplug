import { PageHead } from "@/components/ui/PageHead";
import { useParams } from "react-router-dom";
import MpesaSetup from "./MpesaSetup";

const METHOD_NAMES: Record<string, string> = {
  daraja: "M-Pesa Daraja API",
  manual: "Manual M-Pesa",
  paystack: "Paystack",
};

export default function Finances() {
  const { method } = useParams();
  const methodName = method ? METHOD_NAMES[method] : undefined;

  return (
    <div className="grid gap-4 sm:gap-5">
      <PageHead
        title={methodName ? `Configure ${methodName}` : "Integrations"}
        sub={methodName ? "Add or update the account details and credentials for this payment method." : "Configure how rent payments are collected and where payouts are sent."}
      />
      <MpesaSetup />
    </div>
  );
}

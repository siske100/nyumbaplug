import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Ambient } from "@/components/layout/Ambient";
import { ConnectionNotice } from "@/components/layout/ConnectionNotice";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import { PublicLayout } from "@/components/layout/PublicLayout";
import { HouseLoader } from "@/components/motion/Doodles";
import { ChatView } from "@/components/chat/ChatView";
import { Notice } from "@/components/ui/Notice";
import { RequireRole } from "@/features/auth/guards";
import Browse from "@/pages/Browse";
import Privacy from "@/pages/Privacy";
import SignIn from "@/pages/SignIn";
import Terms from "@/pages/Terms";

// Each area loads only when it is opened, so a visitor browsing houses never downloads the dashboards.
const SignUp = lazy(() => import("@/pages/SignUp"));
const ForgotPassword = lazy(() => import("@/pages/ForgotPassword"));
const Ambassadors = lazy(() => import("@/pages/Ambassadors"));
const Demo = lazy(() => import("@/pages/Demo"));
const AM = {
  Layout: lazy(() => import("@/pages/ambassador/AmbassadorLayout")), Home: lazy(() => import("@/pages/ambassador/Home")), Referrals: lazy(() => import("@/pages/ambassador/Referrals")),
  Earnings: lazy(() => import("@/pages/ambassador/Earnings")), Account: lazy(() => import("@/pages/ambassador/Account")),
};
const House = lazy(() => import("@/pages/House"));
const About = lazy(() => import("@/pages/About"));
const WhyWeAsk = lazy(() => import("@/pages/WhyWeAsk"));
const Support = lazy(() => import("@/pages/Support"));
const InviteAccept = lazy(() => import("@/pages/InviteAccept"));
const PaystackReturn = lazy(() => import("@/pages/PaystackReturn"));
const L = {
  Layout: lazy(() => import("@/pages/landlord/LandlordLayout")), Overview: lazy(() => import("@/pages/landlord/Overview")), Houses: lazy(() => import("@/pages/landlord/Houses")),
  Visits: lazy(() => import("@/pages/landlord/Visits")), Tenants: lazy(() => import("@/pages/landlord/Tenants")),
  TenantProfile: lazy(() => import("@/pages/landlord/TenantProfile")),
  Finances: lazy(() => import("@/pages/landlord/Finances")),
  Accounting: lazy(() => import("@/pages/landlord/Payments")), Documents: lazy(() => import("@/pages/landlord/Documents")),
  ManagementNotices: lazy(() => import("@/pages/landlord/ManagementNotices")),
  Plan: lazy(() => import("@/pages/landlord/Plan")),
  Settings: lazy(() => import("@/pages/landlord/Settings")),
};
const T = {
  Layout: lazy(() => import("@/pages/tenant/TenantLayout")),
  Overview: lazy(() => import("@/pages/tenant/Overview")),
  Pay: lazy(() => import("@/pages/tenant/Pay")),
  Documents: lazy(() => import("@/pages/tenant/Documents")),
};
const A = {
  Layout: lazy(() => import("@/pages/admin/AdminLayout")), Overview: lazy(() => import("@/pages/admin/Overview")), Documents: lazy(() => import("@/pages/admin/Documents")),
  Subscriptions: lazy(() => import("@/pages/admin/Subscriptions")), Payments: lazy(() => import("@/pages/admin/Payments")),
  Payouts: lazy(() => import("@/pages/admin/Payouts")), Risk: lazy(() => import("@/pages/admin/Risk")), Ambassadors: lazy(() => import("@/pages/admin/Ambassadors")), Support: lazy(() => import("@/pages/admin/Support")),
  Notices: lazy(() => import("@/pages/admin/ManagementNotices")),
};

const Missing = () => <><Ambient /><Notice icon="missing" title="Page not found" body="The page you are looking for does not exist." action={{ to: "/", label: "Back to houses" }} /></>;

export default function App() {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname}>
    <ConnectionNotice />
    <Suspense fallback={<HouseLoader />}>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<Browse />} />
          <Route path="about" element={<About />} />
          <Route path="why-we-ask" element={<WhyWeAsk />} />
          <Route path="ambassadors" element={<Ambassadors />} />
          <Route path="house/:id" element={<House />} />
          <Route path="marketplace/*" element={<Navigate to="/" replace />} />
          <Route path="privacy" element={<Privacy />} />
          <Route path="terms" element={<Terms />} />
        </Route>
        <Route path="/invite/:token" element={<InviteAccept />} />
        <Route path="/paystack/return" element={<PaystackReturn />} />
        <Route path="/sign-in" element={<SignIn />} />
        <Route path="/sign-up" element={<SignUp />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ForgotPassword />} />
        <Route path="/ambassadors/join" element={<SignUp variant="ambassador" />} />
        <Route path="/demo" element={<Demo />} />
        <Route path="/ambassador" element={<RequireRole role="ambassador"><AM.Layout /></RequireRole>}>
          <Route index element={<AM.Home />} />
          <Route path="referrals" element={<AM.Referrals />} />
          <Route path="earnings" element={<AM.Earnings />} />
          <Route path="account" element={<AM.Account />} />
        </Route>

        <Route path="/landlord" element={<RequireRole role="landlord"><L.Layout /></RequireRole>}>
          <Route index element={<L.Overview />} />
          <Route path="houses" element={<L.Houses />} />
          <Route path="visits" element={<L.Visits />} />
          <Route path="tenants" element={<L.Tenants />} />
          <Route path="tenants/:id" element={<L.TenantProfile />} />
          <Route path="integrations" element={<L.Finances />} />
          <Route path="integrations/:method" element={<L.Finances />} />
          <Route path="accounting" element={<L.Accounting />} />
          <Route path="finances" element={<Navigate to="/landlord/accounting" replace />} />
          <Route path="payments" element={<Navigate to="/landlord/accounting" replace />} />
          <Route path="mpesa" element={<Navigate to="/landlord/integrations" replace />} />
          <Route path="reminders" element={<Navigate to="/landlord" replace />} />
          <Route path="plan" element={<L.Plan />} />
          <Route path="settings" element={<L.Settings />} />
          <Route path="complaints" element={<ChatView role="landlord" topic="complaint" />} />
          <Route path="maintenance" element={<ChatView role="landlord" topic="maintenance" />} />
          <Route path="notices" element={<Navigate to="/landlord/maintenance" replace />} />
          <Route path="updates" element={<L.ManagementNotices />} />
          <Route path="messaging" element={<Navigate to="/landlord/maintenance" replace />} />
          <Route path="sms" element={<Navigate to="/landlord/maintenance" replace />} />
          <Route path="documents" element={<L.Documents />} />
          <Route path="support" element={<Support />} />
        </Route>
        <Route path="/tenant" element={<RequireRole role="tenant"><T.Layout /></RequireRole>}>
          <Route index element={<T.Overview />} />
          <Route path="payments" element={<T.Pay />} />
          <Route path="maintenance" element={<ChatView role="tenant" topic="maintenance" />} />
          <Route path="complaints" element={<ChatView role="tenant" topic="complaint" />} />
          <Route path="documents" element={<T.Documents />} />
          <Route path="notices" element={<Navigate to="/tenant/maintenance" replace />} />
          <Route path="support" element={<Navigate to="/tenant/complaints" replace />} />
        </Route>
        <Route path="/marketer/*" element={<Navigate to="/" replace />} />
        <Route path="/client/*" element={<Navigate to="/" replace />} />

        <Route path="/admin" element={<RequireRole role="admin"><A.Layout /></RequireRole>}>
          <Route index element={<A.Overview />} />
          <Route path="documents" element={<A.Documents />} />
          <Route path="subscriptions" element={<A.Subscriptions />} />
          <Route path="payments" element={<A.Payments />} />
          <Route path="payouts" element={<A.Payouts />} />
          <Route path="risk" element={<A.Risk />} />
          <Route path="ambassadors" element={<A.Ambassadors />} />
          <Route path="notices" element={<A.Notices />} />
          <Route path="sms" element={<Navigate to="/admin" replace />} />
          <Route path="support" element={<A.Support />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Route>

        <Route path="/forbidden" element={<><Ambient /><Notice icon="forbidden" title="You do not have access" body="This page belongs to a different kind of account." action={{ to: "/", label: "Back to houses" }} /></>} />
        <Route path="*" element={<Missing />} />
      </Routes>
    </Suspense>
    </ErrorBoundary>
  );
}

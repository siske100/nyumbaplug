import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api";
import type { RiskAction } from "@/api/types";
import { useSession } from "@/features/auth/useSession";
import { qk } from "@/lib/queryKeys";

const useUid = () => useSession().data?.userId ?? "";
const opts = { staleTime: 10_000 };
export const useAdminPayouts = () => { const u = useUid(); return useQuery({ queryKey: [...qk.admin.all(u), "payouts"], queryFn: () => api.admin.payouts(), enabled: !!u, ...opts }); };
export const useAdminPayoutDestinations = () => { const u = useUid(); return useQuery({ queryKey: [...qk.admin.all(u), "payout-destinations"], queryFn: () => api.admin.payoutDestinations(), enabled: !!u, ...opts }); };

export const useAdminLandlords = () => { const u = useUid(); return useQuery({ queryKey: qk.admin.landlords(u), queryFn: () => api.admin.landlords(), enabled: !!u, ...opts }); };
export const useRiskFlags = () => { const u = useUid(); return useQuery({ queryKey: [...qk.admin.all(u), "risk"], queryFn: () => api.admin.riskFlags(), enabled: !!u, ...opts }); };
export const useReviewRiskFlag = () => useAdminMutation((v: { id: string; action: RiskAction; note: string }) => api.admin.reviewRiskFlag(v.id, v.action, v.note), ["risk", "landlords"]);
export const useAmbassadors = () => { const u = useUid(); return useQuery({ queryKey: [...qk.admin.all(u), "ambassadors"], queryFn: () => api.admin.ambassadors(), enabled: !!u, ...opts }); };
export const useAmbassadorStatements = () => { const u = useUid(); return useQuery({ queryKey: [...qk.admin.all(u), "ambassador-statements"], queryFn: () => api.admin.ambassadorStatements(), enabled: !!u, ...opts }); };
export const useAmbassadorAction = () => useAdminMutation((v: { run: () => Promise<unknown> }) => v.run().then(() => undefined), ["ambassadors"]);
export const useAdminKyc = () => { const u = useUid(); return useQuery({ queryKey: qk.admin.kyc(u), queryFn: () => api.admin.kycQueue(), enabled: !!u, ...opts }); };
export const useAdminPayments = () => { const u = useUid(); return useQuery({ queryKey: qk.admin.payments(u), queryFn: () => api.admin.payments(), enabled: !!u, ...opts }); };
/** Signed links last one minute, so they are fetched only when the admin opens a submission. */
export const useKycFileUrl = (path: string | null) =>
  useQuery({ queryKey: ["admin", "kyc-file", path], queryFn: () => api.admin.kycFileUrl(path!), enabled: !!path, staleTime: 45_000, gcTime: 60_000 });

function useAdminMutation<V>(fn: (v: V) => Promise<void>, refresh: ("landlords" | "kyc" | "payments" | "payouts" | "settings" | "risk" | "ambassadors" | "sms-credit")[]) {
  const qc = useQueryClient();
  const u = useUid();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all(refresh.map((k) => qc.invalidateQueries({ queryKey: k === "payouts" || k === "settings" || k === "risk" || k === "ambassadors" || k === "sms-credit" ? [...qk.admin.all(u), k] : qk.admin[k](u) }))),
  });
}

export const useReviewKyc = () => useAdminMutation((v: { id: string; approve: boolean; reason?: string }) => api.admin.reviewKyc(v.id, v.approve, v.reason), ["kyc", "landlords"]);
export const useSuspend = () => useAdminMutation((v: { id: string; reason: string }) => api.admin.suspend(v.id, v.reason), ["landlords"]);
export const useResume = () => useAdminMutation((v: { id: string; ref: string; amount: number }) => api.admin.resume(v.id, v.ref, v.amount), ["landlords", "payments"]);
export const useSendReminder = () => useAdminMutation((id: string) => api.admin.sendReminder(id), ["landlords"]);
export const useAdminPlatformSettings = () => { const u = useUid(); return useQuery({ queryKey: [...qk.admin.all(u), "settings"], queryFn: () => api.admin.platformSettings(), enabled: !!u, ...opts }); };
export const useRetryPayout = () => useAdminMutation((id: string) => api.admin.retryPayout(id), ["payouts"]);
export const useFailPayout = () => useAdminMutation((v: { id: string; reason: string }) => api.admin.failPayout(v.id, v.reason), ["payouts"]);
export const useSetPlatformSetting = () => useAdminMutation((v: { key: string; value: string }) => api.admin.setPlatformSetting(v.key, v.value), ["settings"]);
export const useMarkPayoutPaid = () => useAdminMutation((v: { id: string; ref: string }) => api.admin.markPayoutPaid(v.id, v.ref), ["payouts"]);

import { supabase } from "@/lib/supabase";
import { currentUserId, dbError } from "./helpers";
import type { ChatApi, ChatMessage, ChatThread, ChatTopic } from "./types";

type Row = Record<string, unknown>;

/** Landlord and tenant share the same calls: the database decides which side of each conversation you are on. */
export const chatApi: ChatApi = {
  async threads(topic): Promise<ChatThread[]> {
    const { data, error } = await supabase.rpc("chat_threads", { p_topic: topic ?? null });
    if (error) throw dbError(error);
    return ((data ?? []) as Row[]).map((r): ChatThread => ({
      tenancyId: r.tenancy_id as string, houseId: r.house_id as string, houseTitle: r.house_title as string, unit: (r.unit as string) ?? "",
      tenantName: (r.tenant_name as string) ?? "Tenant", lastBody: (r.last_body as string | null) ?? null, lastTopic: (r.last_topic as ChatTopic | null) ?? null,
      lastAt: (r.last_at as string | null) ?? null, lastMine: Boolean(r.last_mine), unread: Number(r.unread ?? 0),
    }));
  },
  async messages(tenancyId, topic): Promise<ChatMessage[]> {
    const uid = await currentUserId();
    let query = supabase.from("chat_messages").select("id, sender_id, topic, body, broadcast, created_at, read_at").eq("tenancy_id", tenancyId).order("id", { ascending: true }).limit(500);
    if (topic) query = query.eq("topic", topic);
    const { data, error } = await query;
    if (error) throw dbError(error);
    return ((data ?? []) as Row[]).map((r): ChatMessage => ({ id: Number(r.id), mine: r.sender_id === uid, topic: r.topic as ChatTopic, body: r.body as string, at: r.created_at as string, broadcast: Boolean(r.broadcast), read: r.read_at != null }));
  },
  async send(tenancyId, topic, body) {
    const { error } = await supabase.rpc("chat_send", { p_tenancy: tenancyId, p_topic: topic, p_body: body });
    if (error) throw dbError(error);
  },
  async postMaintenance(houseId, body) {
    const { data, error } = await supabase.rpc("chat_post_maintenance", { p_house: houseId, p_body: body });
    if (error) throw dbError(error);
    return Number(data ?? 0);
  },
  async postNotice(houseId, body) {
    const { data, error } = await supabase.rpc("chat_post_notice", { p_house: houseId, p_body: body });
    if (error) throw dbError(error);
    return Number(data ?? 0);
  },
  async markRead(tenancyId, topic) {
    const { error } = await supabase.rpc("chat_mark_read", { p_tenancy: tenancyId, p_topic: topic ?? null });
    if (error) throw dbError(error);
  },
};

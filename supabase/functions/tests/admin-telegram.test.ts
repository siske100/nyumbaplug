import nodeAssert from "node:assert/strict";
import { createTelegramSender, runAdminTelegramAlerts, type AdminTelegramAlert } from "../_shared/admin-telegram.ts";
import type { Rpc } from "../_shared/ops.ts";

const alert: AdminTelegramAlert = {
  id: "alert-1",
  title: "New support request",
  summary: "A user submitted a support request.",
  href: "/admin/support",
  eventType: "support_request",
  entityId: "message-1",
};

Deno.test("admin Telegram alerts are sent and marked in the durable outbox", async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });
    if (fn === "admin_telegram_claim") {
      return { data: [{
        id: alert.id, title: alert.title, summary: alert.summary, href: alert.href,
        event_type: alert.eventType, entity_id: alert.entityId,
      }], error: null };
    }
    if (fn === "admin_telegram_support_context") {
      return { data: [{ request_id: "ticket-1", landlord_name: "Jane Landlord", body: "Cannot open my account" }], error: null };
    }
    return { data: null, error: null };
  };
  const sent: { alert: AdminTelegramAlert; support?: { requestId: string; landlordName: string; body: string } }[] = [];
  const result = await runAdminTelegramAlerts({
    rpc,
    send: async (item, support) => { sent.push({ alert: item, support }); return { chatId: -1001, messageId: 7 }; },
  });
  nodeAssert.deepStrictEqual(result, { telegramSent: 1, telegramFailed: 0 });
  nodeAssert.deepStrictEqual(sent, [{
    alert,
    support: { requestId: "ticket-1", landlordName: "Jane Landlord", body: "Cannot open my account" },
  }]);
  nodeAssert.deepStrictEqual(calls.map((call) => call.fn), ["admin_telegram_claim", "admin_telegram_support_context", "admin_telegram_mark"]);
  nodeAssert.deepStrictEqual(calls[2]?.args, {
    p_id: "alert-1", p_sent: true, p_error: null, p_chat_id: -1001, p_message_id: 7,
  });
});

Deno.test("failed Telegram sends are left pending for retry", async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });
    if (fn === "admin_telegram_claim") {
      return { data: [{
        id: alert.id, title: alert.title, summary: alert.summary, href: alert.href,
        event_type: alert.eventType, entity_id: alert.entityId,
      }], error: null };
    }
    if (fn === "admin_telegram_support_context") {
      return { data: [{ request_id: "ticket-1", landlord_name: "Jane Landlord", body: "Cannot open my account" }], error: null };
    }
    return { data: null, error: null };
  };
  const restore = console.error;
  console.error = () => {};
  try {
    const result = await runAdminTelegramAlerts({ rpc, send: async () => { throw new Error("Telegram network request failed"); } });
    nodeAssert.deepStrictEqual(result, { telegramSent: 0, telegramFailed: 1 });
    nodeAssert.deepStrictEqual(calls[2]?.args, {
      p_id: "alert-1", p_sent: false, p_error: "Telegram network request failed", p_chat_id: null, p_message_id: null,
    });
  } finally {
    console.error = restore;
  }
});

Deno.test("Telegram sender sends a plain-text alert with an app-local admin link", async () => {
  let requestUrl = "";
  let requestBody: Record<string, unknown> = {};
  const sender = createTelegramSender("bot-token", "-1001", "https://houseplug.example", async (input, init) => {
    requestUrl = String(input);
    requestBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 44, chat: { id: -1001 } } }), { status: 200 });
  });
  const delivery = await sender({ ...alert, eventType: "risk_flag" });
  nodeAssert.equal(requestUrl, "https://api.telegram.org/botbot-token/sendMessage");
  nodeAssert.deepStrictEqual(requestBody, {
    chat_id: "-1001",
    text: "HousePlug Kenya · Admin alert\nNew support request\nA user submitted a support request.\nhttps://houseplug.example/admin/support",
    disable_web_page_preview: true,
  });
  nodeAssert.deepStrictEqual(delivery, { chatId: -1001, messageId: 44 });
});

Deno.test("Telegram support alerts include the ticket and shorten long landlord messages", async () => {
  let requestBody: Record<string, unknown> = {};
  const sender = createTelegramSender("bot-token", "-1001", "https://houseplug.example", async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 44, chat: { id: -1001 } } }), { status: 200 });
  });
  await sender(alert, { requestId: "ticket-1", landlordName: "Jane", body: "x".repeat(3000) });
  const text = String(requestBody.text);
  nodeAssert.ok(text.includes("Landlord: Jane\nTicket: ticket-1"));
  nodeAssert.ok(text.includes("[Message shortened]"));
  nodeAssert.ok(text.includes("Reply to this message in the admin chat"));
  nodeAssert.ok(text.length < 4096);
});

Deno.test("Telegram sender rejects a link outside the configured app origin", async () => {
  const sender = createTelegramSender("bot-token", "admin-chat", "https://houseplug.example");
  await nodeAssert.rejects(() => sender({ ...alert, href: "https://attacker.example/" }), /link is invalid/);
});

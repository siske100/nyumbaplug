
import nodeAssert from "node:assert/strict";
import { processTelegramUpdate } from "../_shared/telegram-bot.ts";
import type { Rpc } from "../_shared/ops.ts";

const ticket = "123e4567-e89b-12d3-a456-426614174000";

Deno.test("Telegram support replies follow the replied-to ticket and are idempotent", async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  let duplicate = false;

  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });

    if (fn === "admin_telegram_claim_update") {
      return { data: !duplicate, error: null };
    }
    if (fn === "admin_telegram_authorized") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_support_for_reply") {
      return { data: ticket, error: null };
    }

    return { data: null, error: null };
  };

  const sent: { chat: number; text: string }[] = [];

  const deps = {
    rpc,
    adminChatId: -1001,
    send: async (chat: number, text: string) => {
      sent.push({ chat, text });
    },
  };

  const update = {
    update_id: 501,
    message: {
      message_id: 21,
      from: { id: 7001 },
      chat: { id: -1001, type: "supergroup" },
      text: "I have checked the payment",
      reply_to_message: { message_id: 19 },
    },
  };

  await processTelegramUpdate(update, deps);

  nodeAssert.deepStrictEqual(
    calls.find((item) => item.fn === "admin_telegram_support_reply")?.args,
    {
      p_telegram_user_id: 7001,
      p_request: ticket,
      p_body: "I have checked the payment",
      p_update_id: 501,
    },
  );

  nodeAssert.equal(sent[0]?.chat, -1001);
  nodeAssert.match(
    sent[0]?.text ?? "",
    /visible in the landlord's NyumbaPlug dashboard/,
  );

  duplicate = true;
  const previousCalls = calls.length;

  await processTelegramUpdate(update, deps);

  nodeAssert.equal(calls.length, previousCalls + 1);
  nodeAssert.equal(sent.length, 1);
});

Deno.test("unlinked Telegram users cannot read or change support tickets", async () => {
  const calls: string[] = [];

  const rpc: Rpc = async (fn) => {
    calls.push(fn);

    if (fn === "admin_telegram_claim_update") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_authorized") {
      return { data: false, error: null };
    }

    return { data: null, error: null };
  };

  const sent: string[] = [];

  await processTelegramUpdate(
    {
      update_id: 502,
      message: {
        message_id: 22,
        from: { id: 8002 },
        chat: { id: -1001, type: "supergroup" },
        text: `/reply ${ticket} no`,
      },
    },
    {
      rpc,
      adminChatId: -1001,
      send: async (_chat, text) => {
        sent.push(text);
      },
    },
  );

  nodeAssert.ok(!calls.includes("admin_telegram_support_reply"));
  nodeAssert.deepStrictEqual(sent, []);
});

Deno.test("Telegram account linking accepts only one-time codes in a private chat", async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];

  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });

    if (fn === "admin_telegram_claim_update") {
      return { data: true, error: null };
    }

    return { data: "admin-profile", error: null };
  };

  const sent: string[] = [];
  const token = "A".repeat(43);

  await processTelegramUpdate(
    {
      update_id: 503,
      message: {
        message_id: 23,
        from: { id: 9003 },
        chat: { id: 9003, type: "private" },
        text: `/link ${token}`,
      },
    },
    {
      rpc,
      adminChatId: -1001,
      send: async (_chat, text) => {
        sent.push(text);
      },
    },
  );

  const linkCall = calls.find(
    (item) => item.fn === "admin_telegram_claim_link",
  );

  nodeAssert.equal(linkCall?.args.p_telegram_user_id, 9003);
  nodeAssert.notEqual(linkCall?.args.p_token_hash, token);
  nodeAssert.match(sent[0] ?? "", /now linked/);
});

Deno.test("Telegram /reply displays open support tickets as inline buttons", async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];

  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });

    if (fn === "admin_telegram_claim_update") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_authorized") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_support_inbox") {
      return {
        data: [
          {
            request_id: ticket,
            landlord_name: "Mejja Siske",
            status: "open",
            latest_message: "I have an issue with my payments",
            updated_at: "2026-12-05T19:00:00Z",
          },
        ],
        error: null,
      };
    }

    return { data: null, error: null };
  };

  const sent: {
    chat: number;
    text: string;
    options?: {
      reply_markup?: {
        inline_keyboard?: {
          text: string;
          callback_data: string;
        }[][];
      };
    };
  }[] = [];

  await processTelegramUpdate(
    {
      update_id: 504,
      message: {
        message_id: 24,
        from: { id: 7001 },
        chat: { id: -1001, type: "supergroup" },
        text: "/reply",
      },
    },
    {
      rpc,
      adminChatId: -1001,
      send: async (chat, text, options) => {
        sent.push({ chat, text, options });
      },
    },
  );

  nodeAssert.equal(
    calls.some((item) => item.fn === "admin_telegram_support_inbox"),
    true,
  );

  nodeAssert.match(
    sent[0]?.text ?? "",
    /Select the landlord's support conversation/,
  );

  const buttons =
    sent[0]?.options?.reply_markup?.inline_keyboard;

  nodeAssert.ok(buttons);
  nodeAssert.equal(buttons.length, 1);
  nodeAssert.equal(buttons[0]?.[0]?.callback_data, `reply:${ticket}`);
  nodeAssert.match(buttons[0]?.[0]?.text ?? "", /Mejja Siske/);
  nodeAssert.match(buttons[0]?.[0]?.text ?? "", /payments/);
});

Deno.test("Selecting a Telegram support ticket sends a ForceReply prompt", async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const sent: {
    chat: number;
    text: string;
    options?: {
      reply_markup?: {
        force_reply?: boolean;
        selective?: boolean;
        input_field_placeholder?: string;
      };
    };
  }[] = [];

  const answered: { id: string; text?: string }[] = [];

  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });

    if (fn === "admin_telegram_claim_update") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_authorized") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_support_history") {
      return {
        data: [
          {
            request_id: ticket,
            landlord_name: "Mejja Siske",
            status: "open",
            author_name: "Mejja Siske",
            author_role: "landlord",
            body: "I have an issue with my payments",
            created_at: "2026-12-05T19:00:00Z",
          },
        ],
        error: null,
      };
    }

    return { data: null, error: null };
  };

  await processTelegramUpdate(
    {
      update_id: 505,
      callback_query: {
        id: "callback-505",
        from: { id: 7001 },
        data: `reply:${ticket}`,
        message: {
          message_id: 25,
          from: { id: 9202640810 },
          chat: { id: -1001, type: "supergroup" },
          text: "Select a ticket",
        },
      },
    },
    {
      rpc,
      adminChatId: -1001,
      send: async (chat, text, options) => {
        sent.push({ chat, text, options });
      },
      answerCallbackQuery: async (id, text) => {
        answered.push({ id, text });
      },
    },
  );

  nodeAssert.equal(
    calls.some((item) => item.fn === "admin_telegram_support_history"),
    true,
  );

  nodeAssert.deepStrictEqual(answered, [
    { id: "callback-505", text: "Ticket selected." },
  ]);

  nodeAssert.equal(sent.length, 1);
  nodeAssert.match(sent[0]?.text ?? "", /Reply to Mejja Siske/);
  nodeAssert.match(sent[0]?.text ?? "", new RegExp(`Ticket: ${ticket}`));

  nodeAssert.equal(
    sent[0]?.options?.reply_markup?.force_reply,
    true,
  );
  nodeAssert.equal(
    sent[0]?.options?.reply_markup?.selective,
    true,
  );
  nodeAssert.equal(
    sent[0]?.options?.reply_markup?.input_field_placeholder,
    "Type your support reply...",
  );
});

Deno.test("Replying to the ForceReply prompt saves the message to the selected ticket", async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const sent: { chat: number; text: string }[] = [];

  const prompt = `Reply to Mejja Siske

Ticket: ${ticket}

Reply directly to this message with the response you want to send to the landlord.`;

  const rpc: Rpc = async (fn, args) => {
    calls.push({ fn, args });

    if (fn === "admin_telegram_claim_update") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_authorized") {
      return { data: true, error: null };
    }

    return { data: null, error: null };
  };

  await processTelegramUpdate(
    {
      update_id: 506,
      message: {
        message_id: 27,
        from: { id: 7001 },
        chat: { id: -1001, type: "supergroup" },
        text: "I have checked your payment. Please try again.",
        reply_to_message: {
          message_id: 26,
          text: prompt,
        },
      },
    },
    {
      rpc,
      adminChatId: -1001,
      send: async (chat, text) => {
        sent.push({ chat, text });
      },
    },
  );

  const replyCall = calls.find(
    (item) => item.fn === "admin_telegram_support_reply",
  );

  nodeAssert.deepStrictEqual(replyCall?.args, {
    p_telegram_user_id: 7001,
    p_request: ticket,
    p_body: "I have checked your payment. Please try again.",
    p_update_id: 506,
  });

  nodeAssert.match(
    sent[0]?.text ?? "",
    /visible in the landlord's NyumbaPlug dashboard/,
  );
});

Deno.test("Unauthorized Telegram users cannot select support tickets", async () => {
  const calls: string[] = [];
  const sent: string[] = [];
  const answered: { id: string; text?: string }[] = [];

  const rpc: Rpc = async (fn) => {
    calls.push(fn);

    if (fn === "admin_telegram_claim_update") {
      return { data: true, error: null };
    }
    if (fn === "admin_telegram_authorized") {
      return { data: false, error: null };
    }

    return { data: null, error: null };
  };

  await processTelegramUpdate(
    {
      update_id: 507,
      callback_query: {
        id: "callback-507",
        from: { id: 8002 },
        data: `reply:${ticket}`,
        message: {
          message_id: 28,
          chat: { id: -1001, type: "supergroup" },
          text: "Select a ticket",
        },
      },
    },
    {
      rpc,
      adminChatId: -1001,
      send: async (_chat, text) => {
        sent.push(text);
      },
      answerCallbackQuery: async (id, text) => {
        answered.push({ id, text });
      },
    },
  );

  nodeAssert.ok(
    !calls.includes("admin_telegram_support_history"),
  );
  nodeAssert.ok(
    !calls.includes("admin_telegram_support_reply"),
  );
  nodeAssert.deepStrictEqual(sent, []);
  nodeAssert.deepStrictEqual(answered, [
    { id: "callback-507", text: "You are not authorized." },
  ]);
});

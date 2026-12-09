
import { fromDb, type Rpc } from "./ops.ts";
import {
  sendTelegramText,
  type TelegramSendOptions,
} from "./admin-telegram.ts";

interface TelegramUser {
  id: number;
}

interface TelegramChat {
  id: number;
  type: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  reply_to_message?: {
    message_id: number;
    text?: string;
  };
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  data?: string;
  message?: TelegramMessage;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramBotDeps {
  rpc: Rpc;
  adminChatId: number;
  send(
    chatId: number,
    text: string,
    options?: TelegramSendOptions,
  ): Promise<void>;
  answerCallbackQuery?(callbackQueryId: string, text?: string): Promise<void>;
}

export function createTelegramBotMessenger(
  token: string,
  fetcher: typeof fetch = fetch,
) {
  return async (
    chatId: number,
    text: string,
    options: TelegramSendOptions = {},
  ) => {
    await sendTelegramText(token, chatId, text, fetcher, options);
  };
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function hashToken(token: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    ),
  );

  return [...digest]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function commandParts(text: string) {
  const match = text.trim().match(
    /^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i,
  );

  return match
    ? {
        command: match[1]!.toLowerCase(),
        args: match[2]?.trim() ?? "",
      }
    : null;
}

function rpcMessage(error: { code?: string; message: string }) {
  if (error.code === "P0001") return error.message;
  throw fromDb(error);
}

function formatSupportInbox(
  rows: Record<string, unknown>[],
  page: number,
) {
  if (rows.length === 0) {
    return `Support inbox: no open conversations on page ${page}.`;
  }

  const lines = rows.map((row) =>
    `• ${String(row.request_id)} — ${String(row.landlord_name)}\n  ${
      String(row.latest_message).replace(/\s+/g, " ")
    }`
  );

  return `Open support conversations · page ${page}

${lines.join("\n\n")}

Use /support <ticket-id> [page], /reply to choose a ticket, /resolve <ticket-id>, or /reopen <ticket-id>.`;
}

function formatSupportHistory(
  rows: Record<string, unknown>[],
  requestId: string,
  page: number,
) {
  if (rows.length === 0) {
    return `No messages found for ticket ${requestId}.`;
  }

  const first = rows[0]!;

  const lines = rows.map((row) =>
    `[${String(row.author_name)} · ${String(row.author_role)}]\n${
      String(row.body)
    }`
  );

  const header =
    `Ticket ${requestId} · ${String(first.status)} · ${
      String(first.landlord_name)
    } · page ${page}\n\n`;

  const footer =
    `\n\nUse /reply to choose a ticket, /resolve ${requestId}, or /reopen ${requestId}.`;

  let text = header;

  for (const line of lines) {
    if (text.length + line.length + footer.length > 3600) break;
    text += `${text === header ? "" : "\n\n"}${line}`;
  }

  return `${text}${footer}`;
}

async function sendReply(
  d: TelegramBotDeps,
  message: TelegramMessage,
  requestId: string,
  body: string,
  updateId: number,
) {
  const result = await d.rpc("admin_telegram_support_reply", {
    p_telegram_user_id: message.from!.id,
    p_request: requestId,
    p_body: body,
    p_update_id: updateId,
  });

  if (result.error) {
    await d.send(message.chat.id, rpcMessage(result.error));
    return;
  }

  await d.send(
    message.chat.id,
    "Reply saved to the support conversation and visible in the landlord's NyumbaPlug dashboard.",
  );
}

async function showReplyTickets(
  d: TelegramBotDeps,
  chatId: number,
  userId: number,
) {
  const inbox = await d.rpc("admin_telegram_support_inbox", {
    p_telegram_user_id: userId,
    p_offset: 0,
  });

  if (inbox.error) {
    await d.send(chatId, rpcMessage(inbox.error));
    return;
  }

  const rows =
    (inbox.data as Record<string, unknown>[] | null) ?? [];

  if (rows.length === 0) {
    await d.send(chatId, "There are currently no open support tickets to reply to.");
    return;
  }

  const keyboard = rows.map((row) => {
    const requestId = String(row.request_id);
    const landlord = String(row.landlord_name);
    const latest = String(row.latest_message).replace(/\s+/g, " ");

    return [{
      text: `${landlord}: ${latest}`.slice(0, 60),
      callback_data: `reply:${requestId}`,
    }];
  });

  await d.send(
    chatId,
    "Select the landlord's support conversation you want to reply to:",
    {
      reply_markup: {
        inline_keyboard: keyboard,
      },
    },
  );
}

async function promptForReply(
  d: TelegramBotDeps,
  chatId: number,
  requestId: string,
  userId: number,
) {
  const history = await d.rpc("admin_telegram_support_history", {
    p_telegram_user_id: userId,
    p_request: requestId,
    p_offset: 0,
  });

  if (history.error) {
    await d.send(chatId, rpcMessage(history.error));
    return;
  }

  const rows =
    (history.data as Record<string, unknown>[] | null) ?? [];

  if (rows.length === 0) {
    await d.send(chatId, "This support conversation could not be found.");
    return;
  }

  const first = rows[0]!;
  const landlord = String(first.landlord_name);
  const status = String(first.status);

  if (status !== "open") {
    await d.send(
      chatId,
      `This conversation is currently ${status}. Reopen it before replying.`,
    );
    return;
  }

  await d.send(
    chatId,
    `Reply to ${landlord}

Ticket: ${requestId}

Reply directly to this message with the response you want to send to the landlord.`,
    {
      reply_markup: {
        force_reply: true,
        selective: true,
        input_field_placeholder: "Type your support reply...",
      },
    },
  );
}

async function handleCallbackQuery(
  query: TelegramCallbackQuery,
  d: TelegramBotDeps,
) {
  const message = query.message;
  const userId = query.from.id;

  if (
    !message ||
    !Number.isSafeInteger(userId) ||
    !Number.isSafeInteger(message.chat.id)
  ) {
    await d.answerCallbackQuery?.(query.id, "Invalid selection.");
    return;
  }

  const authorized = await d.rpc("admin_telegram_authorized", {
    p_telegram_user_id: userId,
  });

  if (authorized.error) throw fromDb(authorized.error);

  if (
    authorized.data !== true ||
    !(
      message.chat.id === d.adminChatId ||
      (message.chat.type === "private" && message.chat.id === userId)
    )
  ) {
    await d.answerCallbackQuery?.(query.id, "You are not authorized.");
    return;
  }

  const match = query.data?.match(/^reply:([0-9a-f-]{36})$/i);

  if (!match || !uuidPattern.test(match[1]!)) {
    await d.answerCallbackQuery?.(query.id, "Invalid ticket selection.");
    return;
  }

  await d.answerCallbackQuery?.(query.id, "Ticket selected.");

  await promptForReply(
    d,
    message.chat.id,
    match[1]!,
    userId,
  );
}

export async function processTelegramUpdate(
  update: TelegramUpdate,
  d: TelegramBotDeps,
): Promise<void> {
  if (
    !Number.isSafeInteger(update.update_id) ||
    update.update_id < 0
  ) {
    throw new Error("Invalid Telegram update ID");
  }

  const claimed = await d.rpc("admin_telegram_claim_update", {
    p_update_id: update.update_id,
  });

  if (claimed.error) throw fromDb(claimed.error);
  if (claimed.data !== true) return;

  try {
    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query, d);
    } else {
      const message = update.message;
      const user = message?.from;

      if (
        !message ||
        !user ||
        !Number.isSafeInteger(user.id) ||
        !Number.isSafeInteger(message.chat.id)
      ) {
        const finished = await d.rpc(
          "admin_telegram_finish_update",
          {
            p_update_id: update.update_id,
            p_success: true,
            p_error: null,
          },
        );

        if (finished.error) throw fromDb(finished.error);
        return;
      }

      const parts =
        typeof message.text === "string"
          ? commandParts(message.text)
          : null;

      if (parts?.command === "link") {
        if (
          message.chat.type !== "private" ||
          message.chat.id !== user.id ||
          !/^[A-Za-z0-9_-]{40,64}$/.test(parts.args)
        ) {
          await d.send(
            message.chat.id,
            "For security, link your Telegram account by messaging the bot privately with the one-time code from the admin Support page.",
          );
        } else {
          const linked = await d.rpc(
            "admin_telegram_claim_link",
            {
              p_telegram_user_id: user.id,
              p_token_hash: await hashToken(parts.args),
            },
          );

          if (linked.error) {
            await d.send(message.chat.id, rpcMessage(linked.error));
          } else {
            await d.send(
              message.chat.id,
              "Telegram is now linked to your verified NyumbaPlug admin account. Use the private admin chat for support operations.",
            );
          }
        }
      } else {
        const authorized = await d.rpc(
          "admin_telegram_authorized",
          { p_telegram_user_id: user.id },
        );

        if (authorized.error) throw fromDb(authorized.error);

        if (
          authorized.data === true &&
          (
            message.chat.id === d.adminChatId ||
            (message.chat.type === "private" && message.chat.id === user.id)
          )
        ) {
          await handleAdminMessage(
            message,
            parts,
            update.update_id,
            d,
          );
        } else if (
          parts?.command === "start" &&
          message.chat.type === "private" &&
          message.chat.id === user.id
        ) {
          await d.send(
            message.chat.id,
            "This account is not linked yet. Sign in to NyumbaPlug as an admin, complete the authenticator check, then create a Telegram link code from Admin → Support.",
          );
        }
      }
    }

    const finished = await d.rpc("admin_telegram_finish_update", {
      p_update_id: update.update_id,
      p_success: true,
      p_error: null,
    });

    if (finished.error) throw fromDb(finished.error);
  } catch (error) {
    const reason =
      error instanceof Error
        ? error.message
        : "Telegram update failed";

    const finished = await d.rpc("admin_telegram_finish_update", {
      p_update_id: update.update_id,
      p_success: false,
      p_error: reason,
    });

    if (finished.error) throw fromDb(finished.error);
    throw error;
  }
}

async function handleAdminMessage(
  message: TelegramMessage,
  parts: ReturnType<typeof commandParts>,
  updateId: number,
  d: TelegramBotDeps,
) {
  const chatId = message.chat.id;
  const userId = message.from!.id;

  if (!parts) {
    if (message.reply_to_message) {
      const promptText = message.reply_to_message.text ?? "";
      const promptMatch = promptText.match(
        /Ticket:\s*([0-9a-f-]{36})/i,
      );

      if (promptMatch && uuidPattern.test(promptMatch[1]!)) {
        if (!message.text?.trim()) {
          await d.send(chatId, "Please type a reply message.");
          return;
        }

        await sendReply(
          d,
          message,
          promptMatch[1]!,
          message.text.trim(),
          updateId,
        );
        return;
      }

      const ticket = await d.rpc(
        "admin_telegram_support_for_reply",
        {
          p_chat_id: chatId,
          p_message_id: message.reply_to_message.message_id,
        },
      );

      if (ticket.error) throw fromDb(ticket.error);

      if (
        typeof ticket.data !== "string" ||
        !message.text?.trim()
      ) {
        await d.send(
          chatId,
          "Reply to a support notification with your response, or use /reply to select a ticket.",
        );
        return;
      }

      await sendReply(
        d,
        message,
        ticket.data,
        message.text.trim(),
        updateId,
      );

      return;
    }

    return;
  }

  if (parts.command === "start" || parts.command === "help") {
    await d.send(
      chatId,
      `NyumbaPlug Admin · Support

/support [page] — open conversations
/support <ticket-id> [page] — conversation history
/reply — select a ticket and reply
/reply <ticket-id> <message> — reply directly
/resolve <ticket-id> — resolve a conversation
/reopen <ticket-id> — reopen a conversation

You can also reply directly to a support alert in this chat.`,
    );
    return;
  }

  if (parts.command === "support") {
    const args = parts.args.split(/\s+/).filter(Boolean);
    const isTicket = uuidPattern.test(args[0] ?? "");

    const page = Math.max(
      1,
      Number(isTicket ? args[1] ?? 1 : args[0] ?? 1),
    );

    if (!Number.isSafeInteger(page) || page > 100) {
      await d.send(
        chatId,
        "Page must be a whole number from 1 to 100.",
      );
      return;
    }

    if (isTicket) {
      const history = await d.rpc(
        "admin_telegram_support_history",
        {
          p_telegram_user_id: userId,
          p_request: args[0],
          p_offset: (page - 1) * 12,
        },
      );

      if (history.error) {
        await d.send(chatId, rpcMessage(history.error));
        return;
      }

      await d.send(
        chatId,
        formatSupportHistory(
          (history.data as Record<string, unknown>[] | null) ?? [],
          args[0]!,
          page,
        ),
      );

      return;
    }

    const inbox = await d.rpc(
      "admin_telegram_support_inbox",
      {
        p_telegram_user_id: userId,
        p_offset: (page - 1) * 10,
      },
    );

    if (inbox.error) {
      await d.send(chatId, rpcMessage(inbox.error));
      return;
    }

    await d.send(
      chatId,
      formatSupportInbox(
        (inbox.data as Record<string, unknown>[] | null) ?? [],
        page,
      ),
    );

    return;
  }

  if (parts.command === "reply") {
    if (!parts.args) {
      await showReplyTickets(d, chatId, userId);
      return;
    }

    const split = parts.args.match(
      /^([0-9a-f-]{36})\s+([\s\S]+)$/i,
    );

    if (!split || !uuidPattern.test(split[1]!)) {
      if (uuidPattern.test(parts.args)) {
        await promptForReply(d, chatId, parts.args, userId);
      } else {
        await d.send(
          chatId,
          "Use /reply to select a ticket, or /reply <ticket-id> <message>.",
        );
      }
      return;
    }

    await sendReply(
      d,
      message,
      split[1]!,
      split[2]!.trim(),
      updateId,
    );

    return;
  }

  if (
    parts.command === "resolve" ||
    parts.command === "reopen"
  ) {
    if (!uuidPattern.test(parts.args)) {
      await d.send(
        chatId,
        `Use /${parts.command} <ticket-id>.`,
      );
      return;
    }

    const result = await d.rpc(
      "admin_telegram_support_status",
      {
        p_telegram_user_id: userId,
        p_request: parts.args,
        p_status:
          parts.command === "resolve" ? "resolved" : "open",
      },
    );

    if (result.error) {
      await d.send(chatId, rpcMessage(result.error));
      return;
    }

    await d.send(
      chatId,
      `Support conversation ${
        parts.command === "resolve" ? "resolved" : "reopened"
      }.`,
    );

    return;
  }

  await d.send(chatId, "Unknown command. Use /help.");
}

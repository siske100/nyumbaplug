
import { mustEnv } from "../_shared/http.ts";
import { safeEqual } from "../_shared/text.ts";
import { makeRpc } from "../_shared/wiring.ts";
import {
  createTelegramBotMessenger,
  processTelegramUpdate,
  type TelegramUpdate,
} from "../_shared/telegram-bot.ts";

type ParsedMessage = NonNullable<TelegramUpdate["message"]>;

function parseMessage(value: unknown): ParsedMessage {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new Error("Invalid Telegram message");
  }

  const message = value as Record<string, unknown>;
  const chat = message.chat;

  if (!chat || typeof chat !== "object" || Array.isArray(chat)) {
    throw new Error("Invalid Telegram chat");
  }

  const rawChat = chat as Record<string, unknown>;

  if (
    typeof rawChat.id !== "number" ||
    !Number.isSafeInteger(rawChat.id) ||
    typeof rawChat.type !== "string" ||
    typeof message.message_id !== "number" ||
    !Number.isSafeInteger(message.message_id)
  ) {
    throw new Error("Invalid Telegram message metadata");
  }

  let from: { id: number } | undefined;

  if (message.from !== undefined) {
    if (
      !message.from ||
      typeof message.from !== "object" ||
      Array.isArray(message.from)
    ) {
      throw new Error("Invalid Telegram user");
    }

    const rawFrom = message.from as Record<string, unknown>;

    if (
      typeof rawFrom.id !== "number" ||
      !Number.isSafeInteger(rawFrom.id)
    ) {
      throw new Error("Invalid Telegram user ID");
    }

    from = { id: Number(rawFrom.id) };
  }

  let replyTo:
    | { message_id: number; text?: string }
    | undefined;

  if (message.reply_to_message !== undefined) {
    if (
      !message.reply_to_message ||
      typeof message.reply_to_message !== "object" ||
      Array.isArray(message.reply_to_message)
    ) {
      throw new Error("Invalid Telegram reply");
    }

    const rawReply =
      message.reply_to_message as Record<string, unknown>;

    if (
      typeof rawReply.message_id !== "number" ||
      !Number.isSafeInteger(rawReply.message_id)
    ) {
      throw new Error("Invalid Telegram reply ID");
    }

    if (
      rawReply.text !== undefined &&
      typeof rawReply.text !== "string"
    ) {
      throw new Error("Invalid Telegram reply text");
    }

    replyTo = {
      message_id: Number(rawReply.message_id),
      ...(typeof rawReply.text === "string"
        ? { text: rawReply.text }
        : {}),
    };
  }

  if (
    message.text !== undefined &&
    typeof message.text !== "string"
  ) {
    throw new Error("Invalid Telegram message text");
  }

  return {
    message_id: Number(message.message_id),
    ...(from ? { from } : {}),
    chat: {
      id: Number(rawChat.id),
      type: rawChat.type,
    },
    ...(typeof message.text === "string"
      ? { text: message.text }
      : {}),
    ...(replyTo ? { reply_to_message: replyTo } : {}),
  };
}

function parseUpdate(value: unknown): TelegramUpdate {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new Error("Invalid Telegram update");
  }

  const raw = value as Record<string, unknown>;

  if (
    typeof raw.update_id !== "number" ||
    !Number.isSafeInteger(raw.update_id) ||
    raw.update_id < 0
  ) {
    throw new Error("Invalid Telegram update ID");
  }

  let message: ParsedMessage | undefined;

  if (raw.message !== undefined) {
    message = parseMessage(raw.message);
  }

  let callbackQuery:
    | NonNullable<TelegramUpdate["callback_query"]>
    | undefined;

  if (raw.callback_query !== undefined) {
    if (
      !raw.callback_query ||
      typeof raw.callback_query !== "object" ||
      Array.isArray(raw.callback_query)
    ) {
      throw new Error("Invalid Telegram callback query");
    }

    const callback =
      raw.callback_query as Record<string, unknown>;

    if (
      typeof callback.id !== "string" ||
      !callback.id ||
      !callback.from ||
      typeof callback.from !== "object" ||
      Array.isArray(callback.from)
    ) {
      throw new Error("Invalid Telegram callback metadata");
    }

    const callbackFrom =
      callback.from as Record<string, unknown>;

    if (
      typeof callbackFrom.id !== "number" ||
      !Number.isSafeInteger(callbackFrom.id)
    ) {
      throw new Error("Invalid Telegram callback user");
    }

    if (
      callback.data !== undefined &&
      typeof callback.data !== "string"
    ) {
      throw new Error("Invalid Telegram callback data");
    }

    callbackQuery = {
      id: callback.id,
      from: { id: Number(callbackFrom.id) },
      ...(typeof callback.data === "string"
        ? { data: callback.data }
        : {}),
      ...(callback.message !== undefined
        ? { message: parseMessage(callback.message) }
        : {}),
    };
  }

  return {
    update_id: Number(raw.update_id),
    ...(message ? { message } : {}),
    ...(callbackQuery ? { callback_query: callbackQuery } : {}),
  };
}

async function answerTelegramCallback(
  token: string,
  callbackQueryId: string,
  text?: string,
) {
  let response: Response;

  try {
    response = await fetch(
      `https://api.telegram.org/bot${token}/answerCallbackQuery`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          callback_query_id: callbackQueryId,
          ...(text ? { text } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch {
    throw new Error("Telegram callback acknowledgement failed");
  }

  let result: { ok?: boolean } | null = null;

  try {
    result = await response.json();
  } catch {
    // Treat an unreadable Telegram response as a failure.
  }

  if (!response.ok || result?.ok !== true) {
    throw new Error("Telegram rejected callback acknowledgement");
  }
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const secret =
    Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";

  if (
    !secret ||
    !safeEqual(
      req.headers.get("x-telegram-bot-api-secret-token") ?? "",
      secret,
    )
  ) {
    return json({ error: "Not allowed" }, 403);
  }

  const text = await req.text();

  if (
    new TextEncoder().encode(text).length > 16_000
  ) {
    return json({ error: "Request too large" }, 413);
  }

  let update: TelegramUpdate;

  try {
    update = parseUpdate(JSON.parse(text));
  } catch {
    return json({ error: "Invalid Telegram update" }, 400);
  }

  const configuredChat =
    Deno.env.get("TELEGRAM_ADMIN_CHAT_ID") ||
    Deno.env.get("TELEGRAM_CHAT_ID");

  const chatId = Number(configuredChat);

  if (
    !configuredChat ||
    !Number.isSafeInteger(chatId) ||
    chatId === 0
  ) {
    console.error("Telegram admin chat is not configured");
    return json({ error: "Telegram is not configured" }, 503);
  }

  try {
    const token = mustEnv("TELEGRAM_BOT_TOKEN");

    await processTelegramUpdate(update, {
      rpc: makeRpc(),
      adminChatId: chatId,
      send: createTelegramBotMessenger(token),
      answerCallbackQuery: (callbackQueryId, callbackText) =>
        answerTelegramCallback(
          token,
          callbackQueryId,
          callbackText,
        ),
    });

    return json({ ok: true }, 200);
  } catch (error) {
    console.error(
      "Telegram webhook failed",
      error instanceof Error
        ? error.message
        : "unknown error",
    );

    return json(
      { error: "Telegram update could not be processed" },
      500,
    );
  }
});

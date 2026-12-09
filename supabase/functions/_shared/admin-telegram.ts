
import { fromDb, type Rpc } from "./ops.ts";

export interface AdminTelegramAlert {
  id: string;
  title: string;
  summary: string;
  href: string;
  eventType: string;
  entityId: string;
}

export interface TelegramSupportContext {
  requestId: string;
  landlordName: string;
  body: string;
}

export interface TelegramDelivery {
  chatId: number;
  messageId: number;
}

export interface TelegramSendOptions {
  reply_markup?: {
    inline_keyboard?: { text: string; callback_data: string }[][];
    force_reply?: boolean;
    selective?: boolean;
    input_field_placeholder?: string;
  };
}

export type AdminTelegramSender = (
  alert: AdminTelegramAlert,
  support?: TelegramSupportContext,
) => Promise<TelegramDelivery>;

export async function sendTelegramText(
  token: string,
  chatId: string | number,
  text: string,
  fetcher: typeof fetch = fetch,
  options: TelegramSendOptions = {},
): Promise<TelegramDelivery> {
  let response: Response;

  try {
    response = await fetcher(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
          ...options,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch {
    throw new Error("Telegram network request failed");
  }

  let result: {
    ok?: boolean;
    result?: {
      message_id?: number;
      chat?: { id?: number };
    };
  } | null = null;

  try {
    result = await response.json();
  } catch {
    // Treat an unreadable provider response as a retryable failure.
  }

  const messageId = result?.result?.message_id;
  const deliveredChatId = result?.result?.chat?.id;

  if (
    !response.ok ||
    result?.ok !== true ||
    !Number.isSafeInteger(messageId) ||
    !Number.isSafeInteger(deliveredChatId)
  ) {
    throw new Error(
      `Telegram rejected the message (HTTP ${response.status})`,
    );
  }

  return {
    chatId: deliveredChatId!,
    messageId: messageId!,
  };
}

export async function runAdminTelegramAlerts(
  d: { rpc: Rpc; send: AdminTelegramSender },
  limit = 50,
) {
  const claimed = await d.rpc("admin_telegram_claim", {
    p_limit: limit,
  });

  if (claimed.error) throw fromDb(claimed.error);

  const rows =
    (claimed.data as Record<string, unknown>[] | null) ?? [];

  const alerts = rows.map((row): AdminTelegramAlert => ({
    id: String(row.id),
    title: String(row.title),
    summary: String(row.summary),
    href: String(row.href),
    eventType: String(row.event_type),
    entityId: String(row.entity_id),
  }));

  let sent = 0;
  let failed = 0;

  for (const alert of alerts) {
    try {
      let support: TelegramSupportContext | undefined;

      if (alert.eventType === "support_request") {
        const context = await d.rpc(
          "admin_telegram_support_context",
          { p_message: alert.entityId },
        );

        if (context.error) throw fromDb(context.error);

        const item = (
          context.data as Record<string, unknown>[] | null
        )?.[0];

        if (!item) {
          throw new Error("Support message is no longer available");
        }

        support = {
          requestId: String(item.request_id),
          landlordName: String(item.landlord_name),
          body: String(item.body),
        };
      }

      const delivery = await d.send(alert, support);

      const marked = await d.rpc("admin_telegram_mark", {
        p_id: alert.id,
        p_sent: true,
        p_error: null,
        p_chat_id: delivery.chatId,
        p_message_id: delivery.messageId,
      });

      if (marked.error) throw fromDb(marked.error);

      sent++;
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : "Telegram request failed";

      console.error(
        "admin Telegram alert failed",
        alert.id,
        reason,
      );

      const marked = await d.rpc("admin_telegram_mark", {
        p_id: alert.id,
        p_sent: false,
        p_error: reason,
        p_chat_id: null,
        p_message_id: null,
      });

      if (marked.error) throw fromDb(marked.error);

      failed++;
    }
  }

  return {
    telegramSent: sent,
    telegramFailed: failed,
  };
}

export function createTelegramSender(
  token: string,
  chatId: string,
  appOrigin: string,
  fetcher: typeof fetch = fetch,
): AdminTelegramSender {
  return async (alert, support) => {
    const origin = new URL(appOrigin);
    const href = new URL(alert.href, origin);

    if (href.origin !== origin.origin) {
      throw new Error("Admin alert link is invalid");
    }

    const supportBody = support
      ? Array.from(support.body).slice(0, 2500).join("") +
        (Array.from(support.body).length > 2500
          ? "\n[Message shortened]"
          : "")
      : null;

    const text = support && supportBody
      ? `HousePlug Kenya · Admin alert
${alert.title}
Landlord: ${support.landlordName}
Ticket: ${support.requestId}

${supportBody}

Reply to this message in the admin chat to respond.
${href.href}`
      : `HousePlug Kenya · Admin alert
${alert.title}
${alert.summary}
${href.href}`;

    return sendTelegramText(token, chatId, text, fetcher);
  };
}


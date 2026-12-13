import { createHash } from "crypto";

/**
 * The hosts' Telegram group. A bot (made with @BotFather) posts each website chat message there;
 * a host answers by replying to that message, and the bot's webhook passes the answer back to the guest.
 *
 * TELEGRAM_BOT_TOKEN: the token @BotFather gives you.
 * TELEGRAM_CHAT_ID:   the group's id. Add the bot to the group and send /chatid there to see it.
 * The webhook is registered from the admin (Setup → Connect Telegram).
 */

export function telegramToken() {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
}

export function telegramChatId() {
  return process.env.TELEGRAM_CHAT_ID?.trim() ?? "";
}

export function telegramConfigured() {
  return Boolean(telegramToken() && telegramChatId());
}

/** Telegram sends this back in a header on every webhook call; derived from the token, so no extra setting. */
export function webhookSecret() {
  return createHash("sha256").update(`sea-ski-telegram-webhook:${telegramToken()}`).digest("hex").slice(0, 48);
}

export function escHtml(value: string) {
  return value.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
}

type TgResult<T> = { ok: boolean; result?: T; description?: string };

export async function telegram<T = unknown>(method: string, payload: Record<string, unknown> = {}): Promise<TgResult<T>> {
  const token = telegramToken();
  if (!token) return { ok: false, description: "TELEGRAM_BOT_TOKEN is not set" };
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    return (await response.json()) as TgResult<T>;
  } catch (error) {
    return { ok: false, description: error instanceof Error ? error.message : "Telegram didn't answer" };
  }
}

/** Posts to the hosts' group. Returns the Telegram message id, or null if it didn't go through. */
export async function postToHosts(html: string, replyTo?: number | null): Promise<number | null> {
  if (!telegramConfigured()) return null;
  const sent = await telegram<{ message_id: number }>("sendMessage", {
    chat_id: telegramChatId(),
    text: html,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
  if (!sent.ok) console.warn("Telegram sendMessage failed:", sent.description);
  return sent.ok && sent.result ? sent.result.message_id : null;
}

export async function replyInChat(chatId: number | string, text: string, replyTo?: number) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
}

/** A small 👍 under the host's message so they know it reached the guest. */
export async function react(chatId: number | string, messageId: number, emoji = "👍") {
  return telegram("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji }] });
}

export async function connectWebhook(siteUrl: string) {
  return telegram("setWebhook", {
    url: `${siteUrl}/api/telegram/webhook`,
    secret_token: webhookSecret(),
    allowed_updates: ["message"],
    drop_pending_updates: true,
  });
}

export type WebhookInfo = { url: string; pending_update_count: number; last_error_message?: string; last_error_date?: number };

export async function webhookInfo() {
  return telegram<WebhookInfo>("getWebhookInfo");
}

export async function botName() {
  const me = await telegram<{ username: string }>("getMe");
  return me.ok && me.result ? me.result.username : null;
}

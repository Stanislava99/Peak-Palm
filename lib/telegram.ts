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
    // TELEGRAM_API_URL only for local testing against a stand-in server; normally unset.
    const base = process.env.TELEGRAM_API_URL?.trim() || "https://api.telegram.org";
    const response = await fetch(`${base}/bot${token}/${method}`, {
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

/**
 * Posts to the hosts' group, inside a topic when one is given. Returns the Telegram message id,
 * or null with Telegram's reason (e.g. the topic was deleted).
 */
export async function postToHosts(html: string, opts: { replyTo?: number | null; topic?: number | null } = {}): Promise<{ id: number | null; error?: string }> {
  if (!telegramConfigured()) return { id: null, error: "not configured" };
  const sent = await telegram<{ message_id: number }>("sendMessage", {
    chat_id: telegramChatId(),
    text: html,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(opts.topic ? { message_thread_id: opts.topic } : {}),
    ...(opts.replyTo ? { reply_parameters: { message_id: opts.replyTo, allow_sending_without_reply: true } } : {}),
  });
  if (!sent.ok) console.warn("Telegram sendMessage failed:", sent.description);
  return sent.ok && sent.result ? { id: sent.result.message_id } : { id: null, error: sent.description };
}

/** Topic colours Telegram allows; Villa Kaja blue, Jani's yellow, the rest violet. */
const TOPIC_COLOURS = { kaja: 0x6fb9f0, janis: 0xffd67e, other: 0xcb86db } as const;

/** A new topic for one guest conversation. Needs Topics on in the group and the bot as admin with "Manage topics". */
export async function createTopic(name: string, colour: keyof typeof TOPIC_COLOURS): Promise<number | null> {
  if (!telegramConfigured()) return null;
  const made = await telegram<{ message_thread_id: number }>("createForumTopic", {
    chat_id: telegramChatId(),
    name: name.slice(0, 128),
    icon_color: TOPIC_COLOURS[colour],
  });
  if (!made.ok) console.warn("Telegram createForumTopic failed:", made.description);
  return made.ok && made.result ? made.result.message_thread_id : null;
}

export async function renameTopic(topic: number, name: string) {
  return telegram("editForumTopic", { chat_id: telegramChatId(), message_thread_id: topic, name: name.slice(0, 128) });
}

export async function deleteTopic(topic: number) {
  return telegram("deleteForumTopic", { chat_id: telegramChatId(), message_thread_id: topic });
}

/** Whether the group has Topics turned on and the bot may create them (for the admin Setup page). */
export async function topicSupport(): Promise<{ forum: boolean; canManage: boolean } | null> {
  if (!telegramConfigured()) return null;
  const token = telegramToken();
  const botId = Number(token.split(":")[0]);
  const [chat, member] = await Promise.all([
    telegram<{ is_forum?: boolean }>("getChat", { chat_id: telegramChatId() }),
    telegram<{ status: string; can_manage_topics?: boolean }>("getChatMember", { chat_id: telegramChatId(), user_id: botId }),
  ]);
  if (!chat.ok) return null;
  const admin = member.ok && member.result ? member.result.status === "administrator" || member.result.status === "creator" : false;
  return { forum: Boolean(chat.result?.is_forum), canManage: admin && member.result?.can_manage_topics !== false };
}

export async function replyInChat(chatId: number | string, text: string, replyTo?: number, topic?: number) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    ...(topic ? { message_thread_id: topic } : {}),
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
}

/** A reaction under a host message: 👀 the guest has seen it, 🕊 it was emailed. */
export async function react(chatId: number | string, messageId: number, emoji: string) {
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

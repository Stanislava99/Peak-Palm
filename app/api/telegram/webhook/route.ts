import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";
import { CHAT_MAX, addMessage, getThread, setTelegramId, threadForTelegram } from "@/lib/chat";
import { deliverHostReply } from "@/lib/chat-notify";
import { escHtml, react, replyInChat, telegramChatId, telegramToken, webhookSecret } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type TgMessage = {
  message_id: number;
  chat: { id: number; type: string; title?: string };
  from?: { id: number; is_bot: boolean; first_name: string };
  text?: string;
  caption?: string;
  reply_to_message?: { message_id: number };
};

const ok = () => NextResponse.json({ ok: true });

/**
 * Telegram calls this for each message the bot can see in the hosts' group: commands, and replies to
 * the bot's own messages (bots in groups don't see other chatter). Always answers 200, so Telegram
 * doesn't retry; problems are told to the hosts in the group instead.
 */
export async function POST(request: Request) {
  if (!telegramToken()) return NextResponse.json({ error: "Telegram is not set up" }, { status: 503 });
  const given = Buffer.from(request.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const expected = Buffer.from(webhookSecret());
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const update = (await request.json().catch(() => null)) as { message?: TgMessage } | null;
  const message = update?.message;
  if (!message || message.from?.is_bot) return ok();
  const chatId = message.chat.id;
  const text = (message.text ?? message.caption ?? "").trim();

  // Setup helper: shows the id to put in TELEGRAM_CHAT_ID.
  if (/^\/(chatid|start)(@\w+)?$/i.test(text)) {
    const here = String(chatId) === telegramChatId();
    await replyInChat(
      chatId,
      here
        ? "✅ This group is connected. Guest messages from the website arrive here: swipe to reply to one and your answer goes straight to the guest."
        : `This chat’s id is <code>${chatId}</code>.\nPut it in TELEGRAM_CHAT_ID in Vercel, redeploy, and guest messages will arrive here.`,
      message.message_id,
    );
    return ok();
  }

  if (String(chatId) !== telegramChatId()) return ok();
  const replyTo = message.reply_to_message?.message_id;
  if (!replyTo) return ok();
  if (!dbConfigured()) return ok();

  const threadId = await threadForTelegram(replyTo).catch(() => null);
  if (!threadId) {
    await replyInChat(chatId, "I can’t tell which guest that reply is for. Swipe to reply to the guest’s message itself.", message.message_id);
    return ok();
  }
  if (!text) {
    await replyInChat(chatId, "Only text can be sent to the guest for now. Please type your answer.", message.message_id);
    return ok();
  }

  const thread = await getThread(threadId);
  if (!thread) return ok();
  const author = (message.from?.first_name ?? "").trim().slice(0, 40) || "Your host";
  const saved = await addMessage(thread.id, "host", author, text.slice(0, CHAT_MAX * 2));
  await setTelegramId(saved.id, message.message_id).catch(() => {});
  const delivered = await deliverHostReply(thread, saved).catch(() => ({ emailed: false }));
  await react(chatId, message.message_id, delivered.emailed ? "🕊" : "👍");
  if (text.length > CHAT_MAX * 2) {
    await replyInChat(chatId, `That message was long, so the guest only got the first ${CHAT_MAX * 2} characters.`, message.message_id);
  }
  if (!thread.email && thread.guestSeenAt && Date.now() - new Date(thread.guestSeenAt).getTime() > 10 * 60_000) {
    await replyInChat(
      chatId,
      `ℹ️ ${escHtml(thread.name || "The guest")} left the website a while ago and gave no email, so they’ll see this when they open the chat again.`,
      message.message_id,
    );
  }
  return ok();
}

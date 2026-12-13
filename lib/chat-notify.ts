import { getThread, lastGuestTelegramId, setTelegramId, setTopic, type ChatMessage, type ChatThread } from "./chat";
import { emailConfigured, sendEmail } from "./email";
import { HOUSE_NAMES, adminChatMessage, guestChatReply } from "./email-templates";
import { contactEmail, notifyEmails } from "./site-config";
import { getSiteUrl } from "./site";
import { createTopic, deleteTopic, escHtml, postToHosts, renameTopic, telegramConfigured } from "./telegram";

const houseOf = (t: ChatThread) => (t.property ? HOUSE_NAMES[t.property] : "Website");
const iconOf = (t: ChatThread) => (t.property === "kaja" ? "🏔" : t.property === "janis" ? "🏖" : "💬");
const shortHouse = (t: ChatThread) => (t.property === "kaja" ? "Kaja" : t.property === "janis" ? "Jani’s" : "Website");

/** The topic's title in Telegram, e.g. "Anna · Kaja · 13 Dec". */
export function topicName(t: ChatThread) {
  const day = new Date(t.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/Sofia" });
  return `${t.name || "Guest"} · ${shortHouse(t)} · ${day}`;
}

function header(thread: ChatThread) {
  return `${iconOf(thread)} <b>New chat · ${escHtml(houseOf(thread))}</b>\n👤 ${escHtml(thread.name || "Guest")}${thread.email ? ` · ${escHtml(thread.email)}` : ""}${thread.page ? `\n📄 ${escHtml(thread.page)}` : ""}`;
}

/** This conversation's topic in the hosts' group: made on the first message. Null if the group has no Topics. */
async function ensureTopic(thread: ChatThread, replacing?: number): Promise<number | null> {
  if (thread.telegramTopicId && !replacing) return thread.telegramTopicId;
  const made = await createTopic(topicName(thread), thread.property ?? "other");
  if (!made) return null;
  if (await setTopic(thread.id, made, replacing)) {
    thread.telegramTopicId = made;
    return made;
  }
  // Another message made the topic a moment earlier: use that one.
  await deleteTopic(made);
  const winner = (await getThread(thread.id).catch(() => null))?.telegramTopicId ?? null;
  thread.telegramTopicId = winner;
  return winner;
}

async function postInTopic(thread: ChatThread, html: string, intro: boolean) {
  let topic = await ensureTopic(thread);
  if (!topic) return null;
  const body = intro ? `${header(thread)}\n\n${html}\n\n<i>Write in this topic to answer. Everything you send here goes to the guest.</i>` : html;
  let sent = await postToHosts(body, { topic });
  if (!sent.id && /thread not found|TOPIC_DELETED|TOPIC_CLOSED/i.test(sent.error ?? "")) {
    // The hosts deleted or closed the topic: start a new one for this guest.
    topic = await ensureTopic(thread, topic);
    if (!topic) return null;
    sent = await postToHosts(`${header(thread)}\n<i>(continued from an earlier topic)</i>\n\n${html}`, { topic });
  }
  return sent.id;
}

/** Sends a guest's chat message to the hosts: to its own Telegram topic, the group itself, or by email as a last resort. */
export async function forwardGuestMessage(thread: ChatThread, message: ChatMessage, first: boolean) {
  if (telegramConfigured()) {
    const inTopic = await postInTopic(thread, escHtml(message.body), first || !thread.telegramTopicId);
    let telegramId = inTopic;
    if (!telegramId) {
      // Group without Topics: everything in one chat, answered by swiping to reply.
      const html = first
        ? `${header(thread)}\n\n${escHtml(message.body)}\n\n<i>Swipe to reply to this message and your answer goes to the guest.</i>`
        : `${iconOf(thread)} <b>${escHtml(thread.name || "Guest")}</b> · ${escHtml(houseOf(thread))}\n${escHtml(message.body)}`;
      const replyTo = first ? null : await lastGuestTelegramId(thread.id).catch(() => null);
      telegramId = (await postToHosts(html, { replyTo })).id;
    }
    if (telegramId) {
      await setTelegramId(message.id, telegramId);
      return { via: "telegram" as const };
    }
  }
  if (emailConfigured()) {
    const sent = await sendEmail({
      to: notifyEmails(),
      replyTo: thread.email || undefined,
      ...adminChatMessage({ house: houseOf(thread), name: thread.name, email: thread.email, message: message.body, page: thread.page }),
    });
    if (sent.sent) return { via: "email" as const };
  }
  return { via: null };
}

/** The guest added their name or email after starting: rename the topic and tell the hosts. */
export async function contactUpdated(thread: ChatThread) {
  if (!telegramConfigured()) return;
  if (thread.telegramTopicId) {
    await renameTopic(thread.telegramTopicId, topicName(thread));
    await postToHosts(`ℹ️ The guest added their contact: ${escHtml(thread.name || "Guest")}${thread.email ? ` · ${escHtml(thread.email)}` : ""}`, {
      topic: thread.telegramTopicId,
    });
  }
}

/** A host's answer is shown in the chat; if the guest has left the page, it is emailed to them too (when they gave an email). */
export async function deliverHostReply(thread: ChatThread, message: ChatMessage) {
  const away = !thread.guestSeenAt || Date.now() - new Date(thread.guestSeenAt).getTime() > 60_000;
  if (!away || !thread.email || !emailConfigured()) return { emailed: false };
  const page = thread.page.startsWith("/") && !thread.page.startsWith("//") ? thread.page : "/";
  const sent = await sendEmail({
    to: [thread.email],
    replyTo: contactEmail(),
    ...guestChatReply({
      firstName: thread.name.split(" ")[0] ?? "",
      author: message.author,
      message: message.body,
      link: `${getSiteUrl()}${page}#chat`,
    }),
  });
  return { emailed: sent.sent };
}

/** A reply typed in the admin is also posted in Telegram (in the guest's topic), so both hosts see it. */
export async function mirrorAdminReply(thread: ChatThread, message: ChatMessage) {
  if (!telegramConfigured()) return;
  const html = `↩️ <b>${escHtml(message.author)}</b> answered from the admin:\n${escHtml(message.body)}`;
  const sent = thread.telegramTopicId
    ? await postToHosts(html, { topic: thread.telegramTopicId })
    : await postToHosts(html, { replyTo: await lastGuestTelegramId(thread.id).catch(() => null) });
  if (sent.id) await setTelegramId(message.id, sent.id).catch(() => {});
}

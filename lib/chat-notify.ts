import { lastGuestTelegramId, setTelegramId, type ChatMessage, type ChatThread } from "./chat";
import { emailConfigured, sendEmail } from "./email";
import { HOUSE_NAMES, adminChatMessage, guestChatReply } from "./email-templates";
import { contactEmail, notifyEmails } from "./site-config";
import { getSiteUrl } from "./site";
import { escHtml, postToHosts, telegramConfigured } from "./telegram";

const houseOf = (t: ChatThread) => (t.property ? HOUSE_NAMES[t.property] : "Website");
const iconOf = (t: ChatThread) => (t.property === "kaja" ? "🏔" : t.property === "janis" ? "🏖" : "💬");

/** Sends a guest's chat message to the hosts: to the Telegram group, or by email if Telegram isn't set up or fails. */
export async function forwardGuestMessage(thread: ChatThread, message: ChatMessage, first: boolean) {
  if (telegramConfigured()) {
    const who = escHtml(thread.name || "Guest");
    const html = first
      ? `${iconOf(thread)} <b>New chat · ${escHtml(houseOf(thread))}</b>\n👤 ${who}${thread.email ? ` · ${escHtml(thread.email)}` : ""}\n\n${escHtml(message.body)}\n\n<i>Swipe to reply to this message and your answer goes to the guest.</i>`
      : `${iconOf(thread)} <b>${who}</b> · ${escHtml(houseOf(thread))}\n${escHtml(message.body)}`;
    const replyTo = first ? null : await lastGuestTelegramId(thread.id).catch(() => null);
    const telegramId = await postToHosts(html, replyTo);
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

/** A reply typed in the admin is also posted in the Telegram group, under the guest's message, so both hosts see it. */
export async function mirrorAdminReply(thread: ChatThread, message: ChatMessage) {
  if (!telegramConfigured()) return;
  const replyTo = await lastGuestTelegramId(thread.id).catch(() => null);
  const html = `↩️ <b>${escHtml(message.author)}</b> answered ${escHtml(thread.name || "the guest")} from the admin:\n${escHtml(message.body)}`;
  const telegramId = await postToHosts(html, replyTo);
  if (telegramId) await setTelegramId(message.id, telegramId).catch(() => {});
}

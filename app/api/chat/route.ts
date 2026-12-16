import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/db";
import { CHAT_MAX, addMessage, countGuestMessages, createThread, getThread, markGuestSeen, markRepliesSeen, messagesAfter, threadForGuest, updateContact } from "@/lib/chat";
import { contactUpdated, forwardGuestMessage } from "@/lib/chat-notify";
import { isPropertyId } from "@/lib/properties";
import { NO_STORE, cleanText, clientIp, deny, guard, rateLimit } from "@/lib/security";
import { react, telegramChatId, telegramConfigured } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_GUEST_MESSAGES = 80;

/** The guest's chat window asks for new messages every few seconds. Read-only, so only a light in-memory limit. */
export async function GET(request: Request) {
  if (!dbConfigured()) return deny("Chat isn’t available right now.", 503);
  if (!rateLimit(`chat-poll:${clientIp(request)}`, 90, 60_000)) return deny("Too many requests.", 429);
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  const after = Math.max(0, Number(url.searchParams.get("after")) || 0);
  const thread = await threadForGuest(id, request.headers.get("x-chat-token") ?? "").catch(() => null);
  if (!thread) return deny("Chat not found.", 404);
  // `seen`: the newest message on the guest's screen, sent only while the chat is open. Their replies get 👀 in Telegram.
  const seen = Math.max(0, Number(url.searchParams.get("seen")) || 0);
  const [messages] = await Promise.all([
    messagesAfter(thread.id, after),
    markGuestSeen(thread.id).catch(() => {}),
    seen && telegramConfigured()
      ? markRepliesSeen(thread.id, seen)
          .then((ids) => Promise.all(ids.map((tg) => react(telegramChatId(), tg, "👀"))))
          .catch(() => {})
      : null,
  ]);
  return NextResponse.json({ messages, hasEmail: Boolean(thread.email) }, { headers: NO_STORE });
}

type Payload = {
  action?: "send" | "contact";
  id?: string;
  token?: string;
  property?: string;
  page?: string;
  name?: string;
  email?: string;
  text?: string;
};

export async function POST(request: Request) {
  if (!dbConfigured()) return deny("Chat isn’t available right now.", 503);
  const blocked = await guard(request, "chat", [[20, 10 * 60_000], [120, 24 * 3600_000]]);
  if (blocked) return blocked;
  const body = (await request.json().catch(() => null)) as Payload | null;
  if (!body) return deny("The message could not be read.", 400);

  const name = cleanText(body.name, 80);
  const email = cleanText(body.email, 160).toLowerCase();
  if (email && !emailPattern.test(email)) return deny("That email doesn’t look right.", 400);

  let thread = body.id ? await threadForGuest(String(body.id), String(body.token ?? "")).catch(() => null) : null;
  if (body.id && !thread) return deny("This chat has expired. Reload the page to start a new one.", 404);

  if (body.action === "contact") {
    if (!thread) return deny("Chat not found.", 404);
    if (!email && !name) return deny("Add your email.", 400);
    await updateContact(thread.id, name, email);
    const fresh = await getThread(thread.id).catch(() => null);
    if (fresh) await contactUpdated(fresh).catch(() => {});
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  const text = cleanText(body.text, CHAT_MAX);
  if (text.length < 1) return deny("Write a message first.", 400);

  let created: { id: string; token: string } | null = null;
  let first = false;
  if (!thread) {
    const again = await guard(request, "chat-new", [[4, 10 * 60_000], [15, 24 * 3600_000]]);
    if (again) return again;
    const page = cleanText(body.page, 200);
    created = await createThread({
      property: isPropertyId(body.property) ? body.property : null,
      name,
      email,
      page: page.startsWith("/") && !page.startsWith("//") ? page : "/",
    });
    thread = await threadForGuest(created.id, created.token);
    first = true;
    if (!thread) return deny("The chat could not be started. Please try again.", 503);
  } else if ((await countGuestMessages(thread.id)) >= MAX_GUEST_MESSAGES) {
    return deny("This chat is full. Please email or call us instead.", 429);
  }

  const message = await addMessage(thread.id, "guest", thread.name, text);
  const forwarded = await forwardGuestMessage(thread, message, first).catch(() => ({ via: null }));
  if (!forwarded.via) console.warn(`Chat ${thread.id}: message ${message.id} saved but not forwarded (no Telegram or email)`);
  return NextResponse.json({ ok: true, message, ...(created ? created : {}) }, { headers: NO_STORE });
}

import { NextResponse } from "next/server";
import { brand } from "@/lib/brand";
import { CHAT_MAX, addMessage, getThread } from "@/lib/chat";
import { deliverHostReply, mirrorAdminReply } from "@/lib/chat-notify";
import { dbConfigured } from "@/lib/db";
import { currentAdmin } from "@/lib/host-auth";
import { NO_STORE, cleanText, deny, guard } from "@/lib/security";
import { getSiteUrl } from "@/lib/site";
import { connectWebhook, telegramToken } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Payload = { action?: "reply" | "connect-telegram"; id?: string; text?: string };

/** Admin: answer a website chat, or connect the Telegram bot to this site. */
export async function POST(request: Request) {
  const blocked = await guard(request, "admin-chat", [[60, 10 * 60_000]]);
  if (blocked) return blocked;
  const admin = await currentAdmin();
  if (!admin) return deny("Please log in again.", 401);
  const body = (await request.json().catch(() => null)) as Payload | null;

  if (body?.action === "connect-telegram") {
    if (!telegramToken()) return deny("Add TELEGRAM_BOT_TOKEN in Vercel first, then redeploy.", 400);
    const result = await connectWebhook(getSiteUrl());
    if (!result.ok) return deny(`Telegram said: ${result.description ?? "no answer"}`, 502);
    return NextResponse.json({ ok: true, message: "Connected. Telegram will now pass the hosts’ replies to the site." }, { headers: NO_STORE });
  }

  if (!dbConfigured()) return deny("The database isn’t connected.", 503);
  const text = cleanText(body?.text, CHAT_MAX * 2);
  if (!body?.id || !text) return deny("Write a reply first.", 400);
  const thread = await getThread(String(body.id));
  if (!thread) return deny("That chat no longer exists.", 404);

  const message = await addMessage(thread.id, "host", brand.hosts, text);
  const [delivered] = await Promise.all([
    deliverHostReply(thread, message).catch(() => ({ emailed: false })),
    mirrorAdminReply(thread, message).catch(() => {}),
  ]);
  return NextResponse.json(
    { ok: true, message: delivered.emailed ? "Sent. The guest had left the page, so it was emailed to them too." : "Sent." },
    { headers: NO_STORE },
  );
}

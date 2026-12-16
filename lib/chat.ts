import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { q } from "./db";
import type { PropertyId } from "./properties";

/**
 * Website chat: guests write from the chat bubble, the hosts answer in Telegram (or in the admin).
 * A thread is identified by a random id plus a secret token that only the guest's browser holds.
 */

export const CHAT_MAX = 1000;

export type ChatMessage = { id: number; sender: "guest" | "host"; author: string; body: string; at: string };
export type ChatThread = {
  id: string;
  property: PropertyId | null;
  name: string;
  email: string;
  page: string;
  createdAt: string;
  lastGuestAt: string | null;
  lastHostAt: string | null;
  guestSeenAt: string | null;
  telegramTopicId: number | null;
};

type ThreadRow = {
  id: string;
  token_hash: string;
  property: string | null;
  name: string;
  email: string;
  page: string;
  created_at: Date;
  last_guest_at: Date | null;
  last_host_at: Date | null;
  guest_seen_at: Date | null;
  telegram_topic_id: string | null;
};
type MessageRow = { id: string; sender: "guest" | "host"; author: string; body: string; created_at: Date };

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

function toThread(r: ThreadRow): ChatThread {
  return {
    id: r.id,
    property: r.property === "kaja" || r.property === "janis" ? r.property : null,
    name: r.name,
    email: r.email,
    page: r.page,
    createdAt: new Date(r.created_at).toISOString(),
    lastGuestAt: iso(r.last_guest_at),
    lastHostAt: iso(r.last_host_at),
    guestSeenAt: iso(r.guest_seen_at),
    telegramTopicId: r.telegram_topic_id ? Number(r.telegram_topic_id) : null,
  };
}

function toMessage(r: MessageRow): ChatMessage {
  return { id: Number(r.id), sender: r.sender, author: r.author, body: r.body, at: new Date(r.created_at).toISOString() };
}

export async function createThread(input: { property: PropertyId | null; name: string; email: string; page: string }) {
  const id = randomBytes(9).toString("base64url");
  const token = randomBytes(24).toString("base64url");
  await q("insert into chat_threads (id, token_hash, property, name, email, page) values ($1, $2, $3, $4, $5, $6)", [
    id,
    hash(token),
    input.property,
    input.name,
    input.email,
    input.page,
  ]);
  return { id, token };
}

/** The thread, if the token is the one handed out when it was created. */
export async function threadForGuest(id: string, token: string): Promise<ChatThread | null> {
  if (!id || !token || id.length > 40 || token.length > 80) return null;
  const rows = await q<ThreadRow>("select * from chat_threads where id = $1", [id]);
  const row = rows[0];
  if (!row) return null;
  const a = Buffer.from(row.token_hash);
  const b = Buffer.from(hash(token));
  return a.length === b.length && timingSafeEqual(a, b) ? toThread(row) : null;
}

export async function getThread(id: string): Promise<ChatThread | null> {
  const rows = await q<ThreadRow>("select * from chat_threads where id = $1", [id]);
  return rows[0] ? toThread(rows[0]) : null;
}

export async function updateContact(id: string, name: string, email: string) {
  await q(
    "update chat_threads set name = case when $2 = '' then name else $2 end, email = case when $3 = '' then email else $3 end where id = $1",
    [id, name, email],
  );
}

export async function addMessage(threadId: string, sender: "guest" | "host", author: string, body: string): Promise<ChatMessage> {
  const rows = await q<MessageRow>(
    "insert into chat_messages (thread_id, sender, author, body) values ($1, $2, $3, $4) returning id::text as id, sender, author, body, created_at",
    [threadId, sender, author, body],
  );
  await q(`update chat_threads set ${sender === "guest" ? "last_guest_at" : "last_host_at"} = now() where id = $1`, [threadId]);
  return toMessage(rows[0]);
}

/**
 * Host replies up to `upToId` that the guest now has on screen and that weren't marked yet. Marks them,
 * once (the update is atomic, so two polls can't both claim one), and returns their Telegram message ids.
 */
export async function markRepliesSeen(threadId: string, upToId: number): Promise<number[]> {
  const rows = await q<{ telegram_id: string }>(
    "update chat_messages set seen_at = now() where thread_id = $1 and id <= $2 and sender = 'host' and seen_at is null and telegram_id is not null returning telegram_id::text",
    [threadId, upToId],
  );
  return rows.map((r) => Number(r.telegram_id));
}

export async function setTelegramId(messageId: number, telegramId: number) {
  await q("update chat_messages set telegram_id = $2 where id = $1", [messageId, telegramId]);
}

/**
 * Saves the conversation's Telegram topic. Only the first one wins (two quick messages could both try
 * to make one); returns false if another topic was saved first. `replace` swaps a topic that was deleted.
 */
export async function setTopic(threadId: string, topicId: number | null, replace?: number): Promise<boolean> {
  const rows = replace
    ? await q("update chat_threads set telegram_topic_id = $2 where id = $1 and telegram_topic_id = $3 returning id", [threadId, topicId, replace])
    : await q("update chat_threads set telegram_topic_id = $2 where id = $1 and telegram_topic_id is null returning id", [threadId, topicId]);
  return rows.length > 0;
}

export async function threadForTopic(topicId: number): Promise<string | null> {
  const rows = await q<{ id: string }>("select id from chat_threads where telegram_topic_id = $1 limit 1", [topicId]);
  return rows[0]?.id ?? null;
}

/** The thread a Telegram message belongs to (the guest message a host replied to, or an earlier reply). */
export async function threadForTelegram(telegramId: number): Promise<string | null> {
  const rows = await q<{ thread_id: string }>("select thread_id from chat_messages where telegram_id = $1 limit 1", [telegramId]);
  return rows[0]?.thread_id ?? null;
}

/** The latest guest message that went to Telegram, so a reply from the admin can be threaded under it. */
export async function lastGuestTelegramId(threadId: string): Promise<number | null> {
  const rows = await q<{ telegram_id: string }>(
    "select telegram_id::text from chat_messages where thread_id = $1 and sender = 'guest' and telegram_id is not null order by id desc limit 1",
    [threadId],
  );
  return rows[0] ? Number(rows[0].telegram_id) : null;
}

export async function messagesAfter(threadId: string, after = 0): Promise<ChatMessage[]> {
  const rows = await q<MessageRow>(
    "select id::text as id, sender, author, body, created_at from chat_messages where thread_id = $1 and id > $2 order by id limit 200",
    [threadId, after],
  );
  return rows.map(toMessage);
}

export async function countGuestMessages(threadId: string): Promise<number> {
  const rows = await q<{ n: string }>("select count(*)::text as n from chat_messages where thread_id = $1 and sender = 'guest'", [threadId]);
  return Number(rows[0]?.n ?? 0);
}

/** Records that the guest's chat window just checked for replies (so we know whether to email a reply). */
export async function markGuestSeen(threadId: string) {
  await q("update chat_threads set guest_seen_at = now() where id = $1 and (guest_seen_at is null or guest_seen_at < now() - interval '20 seconds')", [
    threadId,
  ]);
}

export type ThreadWithMessages = ChatThread & { messages: ChatMessage[]; waiting: boolean };

/** Recent conversations for the admin, most recent activity first. */
export async function listThreads(limit = 60): Promise<ThreadWithMessages[]> {
  const threads = await q<ThreadRow>(
    "select * from chat_threads where last_guest_at is not null order by greatest(last_guest_at, last_host_at) desc nulls last limit $1",
    [limit],
  );
  if (!threads.length) return [];
  const messages = await q<MessageRow & { thread_id: string }>(
    "select id::text as id, thread_id, sender, author, body, created_at from chat_messages where thread_id = any($1) order by id",
    [threads.map((t) => t.id)],
  );
  return threads.map((row) => {
    const thread = toThread(row);
    const waiting = Boolean(thread.lastGuestAt && (!thread.lastHostAt || thread.lastHostAt < thread.lastGuestAt));
    return { ...thread, waiting, messages: messages.filter((m) => m.thread_id === row.id).map(toMessage) };
  });
}

export async function waitingThreadCount(): Promise<number> {
  const rows = await q<{ n: string }>(
    "select count(*)::text as n from chat_threads where last_guest_at is not null and (last_host_at is null or last_host_at < last_guest_at)",
  );
  return Number(rows[0]?.n ?? 0);
}

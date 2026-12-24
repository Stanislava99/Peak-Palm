import { Pool, type PoolClient, type QueryResultRow } from "pg";

/**
 * Postgres (Neon) — one database per site: the test project and the live project each get their own.
 * Vercel's Neon integration sets DATABASE_URL (pooled). Tables are created automatically on first use.
 *
 * What lives here: bookings and guests, a history of every change, which emails went out,
 * guest reviews, questions from the website, temporary date holds while a guest pays,
 * one-time sign-in links and rate limits. Stripe stays the record for money (payments, refunds,
 * payouts) and keeps a backup of each booking's status in the payment's metadata.
 */
let pool: Pool | null = null;
let ready: Promise<void> | null = null;

/**
 * The connection string. Vercel's Neon integration names it DATABASE_URL, or <PREFIX>_DATABASE_URL
 * when a custom prefix was chosen (here SEA_SKI_TEST_… on the test project, SEA_SKI_PROD_… on live).
 * As a guard, the test site never uses a "PROD" database and the live site never uses a "TEST" one.
 */
export function databaseEnvKey(): string | null {
  const env = process.env;
  const candidates = ["DATABASE_URL", "POSTGRES_URL"];
  const prefixed = Object.keys(env)
    .filter((k) => /^[A-Z0-9_]+_DATABASE_URL$/.test(k))
    .sort();
  const testSite = (env.APP_ENV ?? "").trim().toLowerCase() === "test";
  for (const key of [...candidates, ...prefixed]) {
    if (!env[key]?.trim()) continue;
    if (testSite && /PROD|LIVE/.test(key)) continue;
    if (!testSite && /TEST/.test(key)) continue;
    return key;
  }
  return null;
}

export function dbConfigured() {
  return databaseEnvKey() !== null;
}

function connectionString() {
  const key = databaseEnvKey();
  const url = key ? (process.env[key] ?? "").trim() : "";
  // Neon links say sslmode=require; pg already treats that as full certificate checking but logs a
  // warning on every cold start. Saying verify-full keeps the same (strict) behaviour, without the noise.
  return url.replace(/([?&])sslmode=(require|prefer|verify-ca)(?=&|$)/, "$1sslmode=verify-full");
}

function getPool() {
  if (pool) return pool;
  const url = connectionString();
  if (!url) throw new Error("DATABASE_URL is not set");
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
  pool = new Pool({
    connectionString: url,
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: local ? undefined : { rejectUnauthorized: true },
  });
  pool.on("error", (error) => console.error("Database pool error", error.message));
  return pool;
}

const SCHEMA = `
create table if not exists bookings (
  ref text primary key,
  property text not null check (property in ('kaja', 'janis')),
  check_in date not null,
  check_out date not null,
  guests int not null,
  guest_name text not null,
  guest_email text not null,
  guest_phone text not null default '',
  arrival text not null default '',
  note text not null default '',
  airbnb_total numeric(10,2),
  direct_total numeric(10,2) not null,
  deposit numeric(10,2) not null,
  balance numeric(10,2) not null,
  status text not null check (status in ('awaiting_payment','pending','confirmed','declined','expired','payment_failed','cancelled')),
  stripe_house text not null,
  stripe_session_id text unique,
  stripe_payment_intent text unique,
  hold_until timestamptz,
  deposit_paid_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by text,
  declined_at timestamptz,
  declined_by text,
  refund_id text,
  refunded_at timestamptz,
  balance_cash_at timestamptz,
  balance_cash_by text,
  review_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (check_out > check_in)
);
create index if not exists bookings_by_dates on bookings (property, check_in, check_out);
create index if not exists bookings_by_status on bookings (status);

create table if not exists booking_events (
  id bigserial primary key,
  ref text not null,
  at timestamptz not null default now(),
  actor text not null,
  type text not null,
  detail jsonb
);
create index if not exists booking_events_by_ref on booking_events (ref, at);

create table if not exists emails (
  id bigserial primary key,
  ref text not null,
  kind text not null,
  recipients text not null default '',
  status text not null check (status in ('sending','sent','failed')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (ref, kind)
);

create table if not exists reviews (
  ref text primary key references bookings(ref) on delete cascade,
  property text not null,
  name text not null,
  rating int not null check (rating between 1 and 5),
  text text not null,
  status text not null check (status in ('pending','published','hidden')),
  submitted_at timestamptz not null default now(),
  moderated_at timestamptz,
  moderated_by text
);

create table if not exists questions (
  id bigserial primary key,
  property text,
  name text not null,
  email text not null,
  message text not null,
  created_at timestamptz not null default now()
);

create table if not exists login_tokens (
  nonce text primary key,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz not null default now()
);

create table if not exists rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);

-- Offers by email: the guest ticks an optional box at checkout (stored on the booking);
-- unsubscribing or a host removing them is recorded here, per email address.
alter table bookings add column if not exists marketing_opt_in_at timestamptz;
create table if not exists marketing_optouts (
  email text primary key,
  at timestamptz not null default now(),
  source text not null default 'guest'
);

create table if not exists app_meta (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

create table if not exists price_defaults (
  property text primary key check (property in ('kaja', 'janis')),
  nightly numeric(10,2) check (nightly is null or nightly > 0),
  cleaning numeric(10,2) not null default 0 check (cleaning >= 0),
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists price_periods (
  id bigserial primary key,
  property text not null check (property in ('kaja', 'janis')),
  date_from date not null,
  date_to date not null,
  nightly numeric(10,2) not null check (nightly > 0),
  label text not null default '',
  created_by text,
  created_at timestamptz not null default now(),
  check (date_to >= date_from)
);
create index if not exists price_periods_by_house on price_periods (property, date_from);
-- Nights the hosts close on this site (admin → Prices → Block). date_to is the last blocked night.
create table if not exists blocked_nights (
  id bigserial primary key,
  property text not null check (property in ('kaja', 'janis')),
  date_from date not null,
  date_to date not null,
  note text not null default '',
  created_by text,
  created_at timestamptz not null default now(),
  check (date_to >= date_from)
);
create index if not exists blocked_nights_by_house on blocked_nights (property, date_from);
alter table price_defaults add column if not exists min_nights int not null default 1 check (min_nights between 1 and 60);
alter table price_periods add column if not exists min_nights int check (min_nights is null or min_nights between 1 and 60);
alter table price_defaults add column if not exists included_guests int check (included_guests is null or included_guests between 1 and 30);
alter table price_defaults add column if not exists extra_guest numeric(10,2) not null default 0 check (extra_guest >= 0);
alter table price_defaults add column if not exists discount numeric(5,2) not null default 10 check (discount between 0 and 90);
alter table price_periods add column if not exists discount numeric(5,2) check (discount is null or discount between 0 and 90);

-- Website chat. The guest's browser keeps the thread id and a secret (only its hash is stored here).
-- Guest messages are forwarded to the hosts' Telegram group; telegram_id links a Telegram message
-- back to its thread, so a host's swipe-reply in Telegram lands in the right chat.
create table if not exists chat_threads (
  id text primary key,
  token_hash text not null,
  property text,
  name text not null default '',
  email text not null default '',
  page text not null default '',
  created_at timestamptz not null default now(),
  last_guest_at timestamptz,
  last_host_at timestamptz,
  guest_seen_at timestamptz
);
create index if not exists chat_threads_by_activity on chat_threads (greatest(last_guest_at, last_host_at) desc);
create table if not exists chat_messages (
  id bigserial primary key,
  thread_id text not null references chat_threads(id) on delete cascade,
  sender text not null check (sender in ('guest', 'host')),
  author text not null default '',
  body text not null,
  telegram_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_by_thread on chat_messages (thread_id, id);
create index if not exists chat_messages_by_telegram on chat_messages (telegram_id) where telegram_id is not null;
-- Each conversation gets its own topic in the hosts' Telegram group (when the group has Topics turned on).
alter table chat_threads add column if not exists telegram_topic_id bigint;
create index if not exists chat_threads_by_topic on chat_threads (telegram_topic_id) where telegram_topic_id is not null;
alter table chat_messages add column if not exists seen_at timestamptz;
`;

/**
 * Creates the tables if they're missing. One transaction with a transaction-level lock, so it is
 * safe when several server instances start at once, and with Neon's connection pooler.
 */
async function migrate() {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(727272)");
    await client.query(SCHEMA);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function ensureDb() {
  if (!ready) {
    ready = migrate().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

export async function q<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  await ensureDb();
  const result = await getPool().query<T>(text, params);
  return result.rows;
}

export async function tx<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensureDb();
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const out = await work(client);
    await client.query("commit");
    return out;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Housekeeping: drop expired sign-in tokens and old rate-limit windows (cheap, runs occasionally). */
export async function tidyDb() {
  await q("delete from login_tokens where expires_at < now() - interval '1 day'");
  await q("delete from rate_limits where window_start < now() - interval '2 days'");
  await q("update bookings set status = 'expired', updated_at = now() where status = 'awaiting_payment' and hold_until < now() - interval '2 days'");
  // Data minimisation (see the privacy notice): checkouts that were never paid are deleted after
  // 30 days, and questions from the website after 2 years.
  await q(
    `with gone as (
       delete from bookings where status in ('awaiting_payment','expired','payment_failed') and deposit_paid_at is null
         and created_at < now() - interval '30 days' returning ref)
     delete from booking_events where ref in (select ref from gone)`,
  );
  await q("delete from questions where created_at < now() - interval '2 years'");
  await q("delete from chat_threads where coalesce(greatest(last_guest_at, last_host_at), created_at) < now() - interval '2 years'");
}

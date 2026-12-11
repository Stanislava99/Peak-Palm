import type { Booking } from "./bookings";
import type { PropertyId } from "./properties";
import { eachNight, nightsBetween } from "./stay";

/**
 * Pure helpers behind /admin: today's movements, the guest list and the revenue figures.
 * Everything here is computed from direct-site bookings only (Airbnb / Booking.com money never
 * reaches this site), so the revenue view is "revenue from the site".
 */

export const HOUSES: Array<{ id: PropertyId; name: string; short: string }> = [
  { id: "kaja", name: "Villa Kaja", short: "Kaja" },
  { id: "janis", name: "Jani’s Beach House", short: "Jani’s" },
];
export const HOUSE_NAME: Record<PropertyId, string> = { kaja: "Villa Kaja", janis: "Jani’s Beach House" };

/** A booking that has money attached: deposit paid, waiting or confirmed. */
export const isLive = (b: Booking) => b.status === "pending" || b.status === "confirmed";

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string) {
  return nightsBetween(from, to);
}

/* ── Today ─────────────────────────────────────────────── */

export type Movements = {
  arrivalsToday: Booking[];
  departuresToday: Booking[];
  inHouse: Booking[];
  nextArrivals: Booking[];
  nextDepartures: Booking[];
};

/** Who arrives, leaves and is staying. Pending stays count too: the guest has paid and is coming unless you decline. */
export function movements(bookings: Booking[], today: string, horizon = 14): Movements {
  const live = bookings.filter(isLive);
  const until = addDays(today, horizon);
  const byIn = (a: Booking, b: Booking) => a.checkIn.localeCompare(b.checkIn);
  const byOut = (a: Booking, b: Booking) => a.checkOut.localeCompare(b.checkOut);
  return {
    arrivalsToday: live.filter((b) => b.checkIn === today),
    departuresToday: live.filter((b) => b.checkOut === today),
    inHouse: live.filter((b) => b.checkIn <= today && b.checkOut > today).sort(byOut),
    nextArrivals: live.filter((b) => b.checkIn > today && b.checkIn <= until).sort(byIn),
    nextDepartures: live.filter((b) => b.checkOut > today && b.checkOut <= until).sort(byOut),
  };
}

/* ── Guests ────────────────────────────────────────────── */

export type Guest = {
  key: string;
  name: string;
  email: string;
  phone: string;
  stays: number;
  nights: number;
  spent: number;
  houses: PropertyId[];
  firstStay: string;
  lastStay: string | null;
  nextStay: string | null;
  refs: string[];
  /** Latest booking ref, for opening the side panel. */
  latestRef: string;
  repeat: boolean;
  /** Agreed to offers by email at checkout (latest time), and hasn't unsubscribed since. */
  offersOk: boolean;
  offersSince: string | null;
  /** When they unsubscribed (or a host removed them), if they did. */
  optedOutAt: string | null;
};

/**
 * One row per guest, matched by email (case-insensitive). Only paid stays count
 * (waiting or confirmed); declined and abandoned checkouts are left out.
 */
export function guestList(bookings: Booking[], today: string, optOuts: Map<string, string> = new Map()): Guest[] {
  const map = new Map<string, Guest>();
  const sorted = bookings.filter(isLive).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  for (const b of sorted) {
    const key = (b.email || b.name).trim().toLowerCase();
    if (!key) continue;
    const nights = nightsBetween(b.checkIn, b.checkOut);
    const g =
      map.get(key) ??
      ({
        key,
        name: b.name,
        email: b.email,
        phone: b.phone,
        stays: 0,
        nights: 0,
        spent: 0,
        houses: [],
        firstStay: b.checkIn,
        lastStay: null,
        nextStay: null,
        refs: [],
        latestRef: b.ref,
        repeat: false,
        offersOk: false,
        offersSince: null,
        optedOutAt: null,
      } satisfies Guest);
    g.stays += 1;
    g.nights += nights;
    g.spent += b.directTotal;
    if (!g.houses.includes(b.property)) g.houses.push(b.property);
    g.refs.push(b.ref);
    g.latestRef = b.ref;
    g.name = b.name || g.name;
    g.phone = b.phone || g.phone;
    if (b.checkIn < today) g.lastStay = b.checkIn;
    else if (!g.nextStay) g.nextStay = b.checkIn;
    g.repeat = g.stays > 1;
    if (b.marketingOptInAt && (!g.offersSince || b.marketingOptInAt > g.offersSince)) g.offersSince = b.marketingOptInAt;
    map.set(key, g);
  }
  for (const g of map.values()) {
    g.optedOutAt = optOuts.get(g.email.trim().toLowerCase()) ?? null;
    g.offersOk = Boolean(g.offersSince && (!g.optedOutAt || g.offersSince > g.optedOutAt));
  }
  return [...map.values()].sort((a, b) => (b.nextStay ?? b.lastStay ?? "").localeCompare(a.nextStay ?? a.lastStay ?? ""));
}

/* ── Revenue ───────────────────────────────────────────── */

export type Money = {
  /** Value of paid stays (waiting + confirmed) by check-in date. */
  booked: number;
  /** Deposits received for live stays plus cash balances marked received. */
  collected: number;
  /** Cash balances still to be paid at check-in (confirmed or waiting). */
  cashDue: number;
  /** Deposits refunded on declined bookings. */
  refunded: number;
  /** What guests saved against the Airbnb price for the same stays. */
  guestSavings: number;
  stays: number;
  nights: number;
  guests: number;
  /** Booked ÷ nights. */
  adr: number;
  avgStay: number;
  /** Days between booking and check-in, on average. */
  leadTime: number;
  /** Estimated Stripe fees on the deposits (EEA card rate; not returned on refunds). */
  stripeFees: number;
  /** Estimated extra the host keeps against the same stays booked on Airbnb (see AIRBNB_HOST_FEE). */
  keptVsAirbnb: number;
  /** Declined ÷ all paid bookings. */
  declineRate: number;
};

/**
 * Estimates for the "direct vs Airbnb" figure. Airbnb's host-only fee (about 15.5%) applies to
 * EEA bookings from mid-October 2026; Stripe's standard EEA card price is 1.5% + €0.25
 * (non-EEA cards cost more). Edit these if your rates differ.
 */
export const AIRBNB_HOST_FEE = 0.155;
export { STRIPE_FEE_PERCENT as STRIPE_PERCENT, STRIPE_FEE_FIXED as STRIPE_FIXED } from "./booking-config";
import { STRIPE_FEE_FIXED as STRIPE_FIXED, STRIPE_FEE_PERCENT as STRIPE_PERCENT, cancellationRefund } from "./booking-config";
export const stripeFee = (amount: number) => (amount > 0 ? amount * STRIPE_PERCENT + STRIPE_FIXED : 0);

const empty = (): Money => ({
  booked: 0, collected: 0, cashDue: 0, refunded: 0, guestSavings: 0, stays: 0, nights: 0, guests: 0, adr: 0, avgStay: 0, leadTime: 0,
  stripeFees: 0, keptVsAirbnb: 0, declineRate: 0,
});

export function money(bookings: Booking[]): Money {
  const m = empty();
  let lead = 0;
  let declined = 0;
  for (const b of bookings) {
    if (b.status === "cancelled") {
      m.refunded += cancellationRefund(b.deposit).refund;
      m.stripeFees += stripeFee(b.deposit);
      continue;
    }
    if (b.status === "declined") {
      m.refunded += b.deposit;
      m.stripeFees += stripeFee(b.deposit);
      declined += 1;
      continue;
    }
    if (!isLive(b)) continue;
    const nights = nightsBetween(b.checkIn, b.checkOut);
    m.booked += b.directTotal;
    m.collected += b.deposit + (b.balancePaid ? b.balance : 0);
    if (!b.balancePaid) m.cashDue += b.balance;
    m.stripeFees += stripeFee(b.deposit);
    if (b.airbnbTotal && b.airbnbTotal > b.directTotal) {
      m.guestSavings += b.airbnbTotal - b.directTotal;
      m.keptVsAirbnb += b.directTotal - stripeFee(b.deposit) - b.airbnbTotal * (1 - AIRBNB_HOST_FEE);
    }
    m.stays += 1;
    m.nights += nights;
    m.guests += b.guests;
    lead += Math.max(0, nightsBetween(b.createdAt.slice(0, 10), b.checkIn));
  }
  m.adr = m.nights ? m.booked / m.nights : 0;
  m.avgStay = m.stays ? m.nights / m.stays : 0;
  m.leadTime = m.stays ? lead / m.stays : 0;
  m.declineRate = m.stays + declined ? declined / (m.stays + declined) : 0;
  return m;
}

export type MonthBar = { key: string; label: string; kaja: number; janis: number; nights: Record<PropertyId, number> };

/* Periods for the revenue view. Stays count by check-in date. Winter runs November to April (ski season),
   summer May to October (beach season). */

export type Period = {
  /** URL value: "all", "2026", "w2026" (winter starting November 2026) or "s2026". */
  key: string;
  kind: "all" | "year" | "winter" | "summer";
  label: string;
  /** Check-in from (inclusive) and to (exclusive), YYYY-MM-DD. Open for "all". */
  from?: string;
  to?: string;
};

const pad = (n: number) => String(n).padStart(2, "0");
const yy = (y: number) => String(y).slice(-2);

export function periodFromKey(key: string | undefined): Period {
  const m = /^(w|s)?(\d{4})$/.exec(key ?? "");
  if (!m) return { key: "all", kind: "all", label: "All time" };
  const y = Number(m[2]);
  if (m[1] === "w") return { key: `w${y}`, kind: "winter", label: `Winter ${yy(y)}–${yy(y + 1)}`, from: `${y}-11-01`, to: `${y + 1}-05-01` };
  if (m[1] === "s") return { key: `s${y}`, kind: "summer", label: `Summer ${y}`, from: `${y}-05-01`, to: `${y}-11-01` };
  return { key: String(y), kind: "year", label: String(y), from: `${y}-01-01`, to: `${y + 1}-01-01` };
}

/** The same period a year earlier, for the comparison under "Booked". */
export function previousPeriod(p: Period): Period | null {
  if (p.kind === "all") return null;
  const y = Number(p.key.replace(/\D/g, ""));
  return periodFromKey(`${p.kind === "winter" ? "w" : p.kind === "summer" ? "s" : ""}${y - 1}`);
}

/** The season a check-in date falls in, as a period key. */
export function seasonKey(date: string) {
  const y = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (month >= 11) return `w${y}`;
  if (month <= 4) return `w${y - 1}`;
  return `s${y}`;
}

export const inPeriod = (b: Booking, p: Period) => (!p.from || b.checkIn >= p.from) && (!p.to || b.checkIn < p.to);

/** Years and seasons that have stays, newest first, always including the current ones. */
export function revenuePeriods(bookings: Booking[], today: string) {
  const years = new Set<number>([Number(today.slice(0, 4))]);
  const seasons = new Set<string>([seasonKey(today)]);
  for (const b of bookings) {
    if (!isLive(b) || !b.checkIn) continue;
    years.add(Number(b.checkIn.slice(0, 4)));
    seasons.add(seasonKey(b.checkIn));
  }
  const seasonOrder = (k: string) => Number(k.slice(1)) + (k[0] === "w" ? 0.5 : 0);
  return {
    years: [...years].sort((a, b) => b - a).map((y) => periodFromKey(String(y))),
    seasons: [...seasons].sort((a, b) => seasonOrder(b) - seasonOrder(a)).map((k) => periodFromKey(k)),
  };
}

/** Months (YYYY-MM) the chart shows: the period's months, or for "all" every month from the first stay to the last. */
export function periodMonths(bookings: Booking[], p: Period, today: string) {
  let from = p.from?.slice(0, 7);
  let to = p.to?.slice(0, 7);
  if (!from || !to) {
    const months = bookings.filter(isLive).map((b) => b.checkIn.slice(0, 7)).sort();
    const year = today.slice(0, 4);
    from = months[0] && months[0] < `${year}-01` ? months[0] : `${year}-01`;
    const last = months[months.length - 1];
    const end = last && last > `${year}-12` ? last : `${year}-12`;
    const [ey, em] = end.split("-").map(Number);
    to = em === 12 ? `${ey + 1}-01` : `${ey}-${pad(em + 1)}`;
  }
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  while (`${y}-${pad(m)}` < to && out.length < 120) {
    out.push(`${y}-${pad(m)}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Booked value per check-in month, split by house (for the bar chart). */
export function monthlyRevenue(bookings: Booking[], months: string[]): MonthBar[] {
  const crossesYears = new Set(months.map((k) => k.slice(0, 4))).size > 1;
  const bars: MonthBar[] = months.map((key) => {
    const [y, m] = key.split("-").map(Number);
    const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
    return { key, label: crossesYears && (m === 1 || key === months[0]) ? `${month} ’${yy(y)}` : month, kaja: 0, janis: 0, nights: { kaja: 0, janis: 0 } };
  });
  const byKey = new Map(bars.map((bar) => [bar.key, bar]));
  for (const b of bookings) {
    const bar = isLive(b) ? byKey.get(b.checkIn.slice(0, 7)) : undefined;
    if (!bar) continue;
    bar[b.property] += b.directTotal;
    bar.nights[b.property] += nightsBetween(b.checkIn, b.checkOut);
  }
  return bars;
}

/* ── Occupancy (calendar) ──────────────────────────────── */

/**
 * Share of nights in [from, to) that are taken, per source. Direct = paid direct stays;
 * other = Airbnb / Booking.com / blocked (minus nights already counted as direct).
 */
export function occupancy(bookings: Booking[], other: Set<string>, property: PropertyId, from: string, to: string) {
  const total = Math.max(1, nightsBetween(from, to));
  const direct = new Set<string>();
  for (const b of bookings) {
    if (b.property !== property || !isLive(b)) continue;
    for (const n of eachNight(b.checkIn, b.checkOut)) if (n >= from && n < to) direct.add(n);
  }
  let elsewhere = 0;
  for (const n of other) if (n >= from && n < to && !direct.has(n)) elsewhere += 1;
  return { total, direct: direct.size, other: elsewhere, rate: (direct.size + elsewhere) / total };
}

/** Consecutive nights merged into ranges [start, endExclusive). */
export function nightRanges(nights: Iterable<string>) {
  const sorted = [...new Set(nights)].sort();
  const ranges: Array<{ start: string; end: string }> = [];
  for (const n of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last.end === n) last.end = addDays(n, 1);
    else ranges.push({ start: n, end: addDays(n, 1) });
  }
  return ranges;
}

/* ── CSV ───────────────────────────────────────────────── */

export function csv(rows: Array<Array<string | number | null | undefined>>) {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? "" : String(v);
    // Stop spreadsheet apps from running a cell as a formula.
    // (A phone number like "+359 88…" is left alone.)
    if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().-]*$/.test(s))) s = `'${s}`;
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { Icon } from "@/components/Icons";
import { HOST_REPLY } from "@/lib/booking-config";
import { bookingFromIntent, forgetBookedNights } from "@/lib/bookings";
import { brand } from "@/lib/brand";
import { formatMoney } from "@/lib/pricing";
import { formatLong } from "@/lib/stay";
import { findSession, paymentsEnabled } from "@/lib/stripe";
import type { Metadata } from "next";
import type Stripe from "stripe";
import { after } from "next/server";
import { dbConfigured } from "@/lib/db";
import { markPaid } from "@/lib/booking-store";
import { notifyDepositPaid } from "@/lib/booking-notify";
import { TrackOnce } from "@/components/TrackOnce";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Booking received", robots: { index: false, follow: false } };

const NAMES = { kaja: "Villa Kaja", janis: "Jani’s Beach House" } as const;

export default async function SuccessPage({ searchParams }: { searchParams: Promise<{ session_id?: string }> }) {
  const { session_id: sessionId } = await searchParams;
  let booking = null;
  if (paymentsEnabled() && sessionId?.startsWith("cs_")) {
    try {
      const found = await findSession(sessionId, ["payment_intent"]);
      if (!found) throw new Error("session not found");
      const session = found.session;
      const intent = session.payment_intent as Stripe.PaymentIntent | null;
      booking = intent ? bookingFromIntent(intent) : null;
      if (booking) forgetBookedNights(booking.property);
      // Safety net if Stripe's notification is late or never arrives: record the payment and send
      // the emails now (each email still goes out only once, whichever request gets there first).
      if (booking && intent && intent.status === "succeeded" && booking.status === "pending" && dbConfigured()) {
        const paidIntent = intent;
        const paidBooking = booking;
        after(async () => {
          try {
            await markPaid(paidIntent);
            await notifyDepositPaid(found.stripe, paidBooking);
          } catch (error) {
            console.warn("Success-page safety net failed", (error as Error).message);
          }
        });
      }
    } catch {
      booking = null;
    }
  }

  return (
    <div className="checkout-page">
      <Header sections={false} />
      <main className="checkout" id="top">
        {booking ? (
          <div className="success-card">
            <TrackOnce
              event="Booking paid"
              onceKey={booking.ref}
              funnel={{
                step: "Booking 6: payment succeeded",
                stay: {
                  house: booking.property,
                  checkIn: booking.checkIn,
                  checkOut: booking.checkOut,
                  guests: booking.guests,
                  total: booking.directTotal,
                },
                // revenue + currency feed Umami's Revenue report; Vercel gets this step from the webhook.
                data: { revenue: Math.round(booking.directTotal), currency: "EUR", deposit: Math.round(booking.deposit) },
                vercel: false,
                stripe: "end",
              }}
              data={{
                house: booking.property,
                nights: Math.round((Date.parse(booking.checkOut) - Date.parse(booking.checkIn)) / 86_400_000),
                guests: booking.guests,
                deposit: Math.round(booking.deposit),
                revenue: Math.round(booking.directTotal),
                currency: "EUR",
              }}
            />
            <span className="success-icon">
              <Icon name="check" size={34} />
            </span>
            <p className="eyebrow">Reference {booking.ref}</p>
            <h1>Thank you, {booking.name.split(" ")[0]}</h1>
            <p className="success-lede">
              We’ve received your deposit of <b>{formatMoney(booking.deposit)}</b> for {NAMES[booking.property]}. Your dates
              are reserved while {brand.host} confirms your booking, {HOST_REPLY}.
            </p>
            <dl className="summary-stay">
              <div>
                <dt>Check-in</dt>
                <dd>{formatLong(booking.checkIn)}</dd>
              </div>
              <div>
                <dt>Check-out</dt>
                <dd>{formatLong(booking.checkOut)}</dd>
              </div>
              <div>
                <dt>Guests</dt>
                <dd>{booking.guests}</dd>
              </div>
              <div>
                <dt>Total</dt>
                <dd>{formatMoney(booking.directTotal)}</dd>
              </div>
            </dl>
            <p className="success-next">
              We’ve emailed a receipt to <b>{booking.email}</b>. Your booking confirmation, with a PDF, follows as soon as{" "}
              {brand.host} confirms. If the dates can’t be confirmed, your deposit is refunded in full. The remaining{" "}
              {formatMoney(booking.balance)} is paid on site, on arrival.
            </p>
            <a className="button primary" href="/">
              Back to {brand.short}
            </a>
          </div>
        ) : (
          <div className="success-card">
            <h1>Booking received</h1>
            <p className="success-lede">
              If you completed the payment, your deposit is received and your confirmation will follow by email.
            </p>
            <a className="button primary" href="/">
              Back to {brand.short}
            </a>
          </div>
        )}
      </main>
      <Footer hideAirbnb />
    </div>
  );
}

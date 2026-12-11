import { Availability } from "@/components/Availability";
import { MeetHosts } from "@/components/MeetHosts";
import { Gallery } from "@/components/Gallery";
import { GuestScore, Stars } from "@/components/GuestScore";
import { Faq, type FaqItem } from "@/components/Faq";
import { Footer } from "@/components/Footer";
import { GroupsBand, type GroupType } from "@/components/GroupsBand";
import { Header } from "@/components/Header";
import { Icon, type IconName } from "@/components/Icons";
import { OfficialSite } from "@/components/OfficialSite";
import { QuickFacts } from "@/components/QuickFacts";
import { janisPhotos, janisRooms } from "@/lib/janis-photos";
import { fetchAirbnbReviews } from "@/lib/reviews";
import { publishedDirectReviews } from "@/lib/guest-reviews";
import { fetchAirbnbRating, type AirbnbRating, type CalendarDay } from "@/lib/listings";
import { getProperty } from "@/lib/properties";
import { calendarWithSources, firstMonths, type CalendarSources } from "@/lib/reservations";
import { houseDiscounts } from "@/lib/price-list";
import { discountLabel } from "@/lib/price-math";
import { paymentsEnabled } from "@/lib/stripe";
import { getSiteUrl } from "@/lib/site";
import { officialSchema } from "@/lib/official";
import Image from "next/image";
import type { Metadata } from "next";

export const revalidate = 1800;

const house = getProperty("janis");

const description =
  "Official website of Jani’s Beach House, Neoi Epivates (Nei Epivates), near Thessaloniki: a whole house for up to 9 guests, about 30 metres from the beach.";

const title = "Jani’s Beach House, Neoi Epivates — beach house for 9 near Thessaloniki";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/janis" },
  openGraph: {
    title,
    description,
    url: "/janis",
    images: [
      {
        url: "/photos/janis/01-cover.jpg",
        alt: "The path from Jani’s Beach House down to the sea",
      },
    ],
  },
};

const facts = [
  { value: String(house.maxGuests), label: "Guests" },
  { value: "3", label: "Bedrooms" },
  { value: "4", label: "Bathrooms" },
  { value: "30 m", label: "To the beach" },
];

const amenities: Array<[IconName, string, string]> = [
  ["sea", "The beach", "A Blue Flag sandy beach about 30 metres from the door, with the gulf in front of the house."],
  ["umbrella", "Sea-view terraces", "Balconies look over the water toward Thessaloniki. Sunbeds and umbrellas are included."],
  ["bed", "Three bedrooms", "All enclosed. One is a duplex, with beds on two levels and its own stairs."],
  ["kitchen", "Kitchen and dining", "The half-basement holds the kitchen, dining table, and living space, and opens to the yard."],
  ["leaf", "Backyard", "A private seating courtyard for coffee and long evenings. Barbecues are not allowed."],
  ["key", "Self check-in", "A lockbox on the door, so the group can arrive without waiting for a handover."],
];

const groupTypes: GroupType[] = [
  ["sea", "Families", "The sandy beach is about 30 metres from the door, and there is a private backyard for coffee and long evenings."],
  ["umbrella", "Friends together", "Sea-view balconies for mornings, one dining table for dinners, and sunbeds and umbrellas included."],
  ["plane", "Easy to reach", "Thessaloniki Airport is about 9 km away, and self check-in means nobody waits for a handover."],
];

function faqs(discountLabel: string): FaqItem[] {
  return [
    {
      question: "How many people can stay at Jani’s Beach House?",
      answer:
        "Up to 9 guests. The house has three enclosed bedrooms, one of them a duplex with beds on two levels, and four bathrooms. The price in the calendar above updates for the number of guests you choose.",
    },
    {
      question: "How far is the beach?",
      answer:
        "About 30 metres. The house faces a Blue Flag sandy beach on the Thermaic Gulf. The beach is public, and sunbeds and umbrellas are included with the house.",
    },
    {
      question: "Is the house good for families or a group of friends?",
      answer:
        "Yes. You get the whole house to yourselves: three bedrooms upstairs, a kitchen, dining table and living room below, sea-view balconies, and a private backyard. Barbecues are not allowed.",
    },
    {
      question: "How far is it from Thessaloniki and the airport?",
      answer:
        "Thessaloniki Airport is about 9 km away and the centre of Thessaloniki about 20 km. Buses run into the city, and restaurants and shops in the village are a short walk.",
    },
    {
      question: "How does check-in work?",
      answer:
        "Self check-in with a lockbox on the door, so your group can arrive without waiting for a handover. Quiet hours are 11:00 pm to 8:00 am.",
    },
    {
      question: "Is it cheaper to book directly?",
      answer: `Yes. Booking on this website is ${discountLabel} below the booking platforms for the same dates. You pay a 50% deposit online and the rest on arrival.`,
    },
  ];
}

const categories: Array<[keyof AirbnbRating["categories"], string]> = [
  ["cleanliness", "Cleanliness"],
  ["accuracy", "Accuracy"],
  ["checkin", "Check-in"],
  ["communication", "Communication"],
  ["location", "Location"],
  ["value", "Value"],
];

export default async function JanisPage() {
  const discount = (await houseDiscounts()).janis;
  const DIRECT_DISCOUNT_LABEL = discountLabel(discount);
  const [rating, reviews, calendar] = await Promise.all([
    fetchAirbnbRating("janis"),
    Promise.all([publishedDirectReviews("janis"), fetchAirbnbReviews("janis")]).then(([direct, airbnb]) => [...direct, ...airbnb]),
    calendarWithSources("janis").then(
      ({ days, sources }) => ({ days, sources, error: null as string | null }),
      () => ({
        days: [] as CalendarDay[],
        sources: { booking: "not-configured" } as CalendarSources,
        error: "The live calendar did not respond just now. Ask the host about your dates below.",
      }),
    ),
  ]);

  return (
    <>
      <Header discount={discount} house="Jani’s Beach House" sibling={{ href: "/villa-kaja", label: "Ski · Bansko" }} />
      <main id="top">
        <section className="hero is-right">
          <Image src="/photos/janis/00-front.jpg" alt="Jani’s Beach House from the front: white balconies, palm trees and the sea at the end of the paved lane" fill priority sizes="100vw" style={{ objectPosition: "40% center" }} />
          <div className="hero-shade" />
          <div className="hero-copy">
            <p className="eyebrow light">Sea · Neoi Epivates · Thermaikos</p>
            <h1 className="hero-title">Jani’s Beach House</h1>
            <p className="hero-sub">A beach house, a short walk from the sand.</p>
            <p className="lede">
              Jani’s Beach House is booked as a whole house for families and friends. The gulf is in front of the
              balconies, and Thessaloniki is a short drive when you want the city.
            </p>
            <div className="rating-row">
              <a className="rating-pill" href={house.airbnbUrl} target="_blank" rel="noreferrer">
                <Stars score={rating.score} size={15} />
                <strong>{rating.score.toFixed(2)}</strong>
                <em>{rating.count} guest reviews</em>
              </a>
            </div>
            <div className="hero-actions">
              <a className="hero-cta" href="#stay">
                Book direct and save {DIRECT_DISCOUNT_LABEL}
              </a>
              <span className="hero-note">{DIRECT_DISCOUNT_LABEL} below booking platforms for the same dates</span>
            </div>
          </div>
        </section>

        <section className="fact-bar" aria-label="At a glance">
          {facts.map((fact) => (
            <div key={fact.label}>
              <strong>{fact.value}</strong>
              <span>{fact.label}</span>
            </div>
          ))}
        </section>

        <section id="house" className="section house">
          <div className="house-copy">
            <p className="eyebrow">The house</p>
            <h2>Mornings on the balcony, evenings in the yard.</h2>
            <p>
              The maisonette sits in a small row of houses between Neoi Epivates and Agia Triada, on a Blue Flag
              beach. Guests have the place to themselves: three bedrooms upstairs, and the kitchen, dining, and living
              room below, opening onto the backyard.
            </p>
            <p>
              Frosina and her husband Nikola look after this house and Villa Kaja in Bansko.
            </p>
            <ul className="house-points">
              <li>Exclusive use for one group</li>
              <li>Sea view from the terraces</li>
              <li>Taverns, cafés, and the beach within a short walk</li>
            </ul>
          </div>
          <div className="house-photos">
            <span className="house-photo"><Image src="/photos/janis/15-beach.jpg" alt="Balcony table looking over the sea" fill sizes="(max-width: 900px) 45vw, 22vw" /></span>
            <span className="house-photo"><Image src="/photos/janis/02-cover.jpg" alt="Living room opening toward the kitchen and dining table" fill sizes="(max-width: 900px) 45vw, 22vw" /></span>
          </div>
        </section>

        <Gallery
          photos={janisPhotos}
          rooms={janisRooms}
          title="The house, from the beach inward"
          intro="From the path down to the sand, through the balconies, and into the rooms."
        />

        <Availability
          discount={discount}
          property="janis"
          maxGuests={house.maxGuests}
          defaultGuests={house.defaultGuests}
          kicker={`The whole house · up to ${house.maxGuests} guests`}
          finePrint="Self check-in with a lockbox. Quiet hours are 11:00 pm to 8:00 am. The house is reserved for your group only."
          airbnbUrl={house.airbnbUrl}
          intro={`Pick your dates and guests to see your direct price, ${DIRECT_DISCOUNT_LABEL} below booking platforms. At checkout you pay a 50% deposit (the rest paid on site, on arrival); the host then confirms your booking by email.`}
          initialDays={firstMonths(calendar.days)}
          initialError={calendar.error}
          initialSources={calendar.sources}
          paymentsOn={paymentsEnabled("janis")}
        />

        <GuestScore
          score={rating.score}
          live={rating.live}
          reviews={reviews}
          count={rating.count}
          airbnbUrl={house.airbnbUrl}
          categories={categories.map(([key, label]) => ({ label, score: rating.categories[key] }))}
        />

        <section className="section amenities">
          <div className="section-head">
            <p className="eyebrow">In the house</p>
            <h2>What you have to yourselves</h2>
          </div>
          <div className="amenity-grid">
            {amenities.map(([icon, title, text]) => (
              <article key={title}>
                <span className="amenity-icon"><Icon name={icon} size={26} /></span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        <GroupsBand
          maxGuests={house.maxGuests}
          intro="Three bedrooms upstairs, the kitchen, dining table, and living room below, and the beach about 30 metres from the door."
          types={groupTypes}
        />

        <MeetHosts property="janis" house="Jani’s Beach House" reviewCount={rating.count} communication={rating.categories.communication} />

        <QuickFacts
          property="janis"
          summary={`Jani’s Beach House is a holiday house in Neoi Epivates (Nei Epivates), Greece, near Thessaloniki, rented as a whole house to one group of up to ${house.maxGuests} guests, about 30 metres from a Blue Flag sandy beach.`}
          rows={[
            ["What it is", "A whole house, booked by one group only"],
            ["Guests", `Up to ${house.maxGuests}`],
            ["Bedrooms", "3 enclosed bedrooms, one of them a duplex with beds on two levels"],
            ["Bathrooms", "4"],
            ["Beach", "Blue Flag sandy beach about 30 metres away, with sunbeds and umbrellas included"],
            ["Extras", "Sea-view balconies, a private backyard, kitchen, dining table and living room"],
            ["Check-in", "Self check-in with a lockbox. Quiet hours 11:00 pm to 8:00 am"],
            ["Nearest airport", "Thessaloniki Airport, about 9 km; Thessaloniki centre about 20 km"],
            ["Booking direct", `${DIRECT_DISCOUNT_LABEL} below booking platforms, with a 50% deposit online and the rest on arrival`],
          ]}
        />

        <Faq items={faqs(DIRECT_DISCOUNT_LABEL)} />

        <section id="location" className="section location">
          <div>
            <p className="eyebrow">Location</p>
            <h2>Neoi Epivates, on the Thermaic Gulf</h2>
            <p>
              The house stands between Neoi Epivates and Agia Triada, in the municipality of Thermaikos. The beach in
              front is public, so you can use it for as long as you like. Buses run into Thessaloniki, and the airport
              is a short drive.
            </p>
            <ul className="nearby">
              <li>Blue Flag beach · about 30 metres</li>
              <li>Restaurants and shops in the village · a short walk</li>
              <li>Thessaloniki Airport · about 9 km</li>
              <li>Thessaloniki centre · about 20 km</li>
            </ul>
            {house.registration ? (
              <p className="house-reg">
                Registered short-term rental · {house.registration.label} {house.registration.number}
              </p>
            ) : null}
            <OfficialSite property="janis" />
          </div>
          <iframe
            title="Map of Jani’s Beach House in Neoi Epivates"
            src="https://www.openstreetmap.org/export/embed.html?bbox=22.880%2C40.494%2C22.910%2C40.510&layer=mapnik&marker=40.502%2C22.8943"
          />
        </section>
      </main>
      <Footer address="Jani’s Beach House, Neoi Epivates, Thermaikos" />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "VacationRental",
            identifier: "janis",
            name: "Jani’s Beach House",
            alternateName: ["Janis Beach House", "Jani's Beach House", "Jani’s Beach House Neoi Epivates", "Jani's Beach House Nei Epivates"],
            ...officialSchema("janis"),
            url: `${getSiteUrl()}/janis`,
            image: janisPhotos.map((p) => `${getSiteUrl()}${p.src}`),
            description:
              `Beachfront house in Neoi Epivates for families and groups of up to ${house.maxGuests} guests, with three bedrooms, four bathrooms, and the sand about 30 metres away.`,
            containsPlace: {
              "@type": "Accommodation",
              additionalType: "EntirePlace",
              numberOfBedrooms: 3,
              numberOfBathroomsTotal: 4,
              occupancy: { "@type": "QuantitativeValue", value: house.maxGuests },
            },
            aggregateRating: {
              "@type": "AggregateRating",
              ratingValue: rating.score,
              reviewCount: rating.count,
              bestRating: 5,
            },
          }),
        }}
      />
    </>
  );
}

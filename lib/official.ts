import type { PropertyId } from "./properties";

/**
 * Who each house is, exactly as on its Google Business Profile, so search engines and AI assistants
 * can match this website to the house. If the address, phone or a profile changes, change it on Google
 * and Bing Places too.
 */
export type OfficialDetails = {
  name: string;
  street: string;
  postalCode: string;
  locality: string;
  region?: string;
  country: string;
  countryCode: string;
  phone: string;
  latitude: number;
  longitude: number;
  /** The house's own Google Maps listing. */
  mapsUrl: string;
  /** Profiles run by the family, linked on the house page and in the footer. */
  social: Array<{ label: string; url: string }>;
  /** The house's listings on other sites: structured data only, so guests aren't sent away to book. */
  listings: string[];
};

export const official: Record<PropertyId, OfficialDetails> = {
  kaja: {
    name: "Villa Kaja",
    street: "18 Sveti Ivan Rilski Street",
    postalCode: "2770",
    locality: "Bansko",
    country: "Bulgaria",
    countryCode: "BG",
    phone: "+359 89 729 8601",
    latitude: 41.8289296,
    longitude: 23.4807983,
    mapsUrl: "https://www.google.com/maps?cid=8058942108587689681",
    social: [
      { label: "Facebook", url: "https://www.facebook.com/VillaKajaBansko/" },
      { label: "Instagram", url: "https://www.instagram.com/villa.kaja.bansko/" },
    ],
    listings: [
      "https://www.airbnb.com/rooms/1849518",
      "https://www.booking.com/hotel/bg/villa-kaja-bansko-bansko.en-gb.html",
      "https://www.tripadvisor.com/Hotel_Review-g318870-d10310083-Reviews-Villa_Kaja-Bansko_Blagoevgrad_Province.html",
      "https://www.vrbo.com/1876010ha",
    ],
  },
  janis: {
    name: "Jani’s Beach House",
    street: "P. Kountouriotou 335",
    postalCode: "570 19",
    locality: "Neoi Epivates",
    region: "Thermaikos",
    country: "Greece",
    countryCode: "GR",
    phone: "+389 71 210 254",
    latitude: 40.5019917,
    longitude: 22.894225,
    mapsUrl: "https://www.google.com/maps?cid=8883172375536587235",
    social: [
      { label: "Facebook", url: "https://www.facebook.com/JanisBeachHouse/" },
      { label: "Instagram", url: "https://www.instagram.com/janis.beach.house/" },
    ],
    listings: [
      "https://www.airbnb.com/rooms/26322352",
      "https://www.booking.com/hotel/gr/janis-beach-house.en-gb.html",
      "https://www.vrbo.com/10345364ha",
    ],
  },
};

/** The identity part of a house's VacationRental structured data. */
export function officialSchema(id: PropertyId) {
  const o = official[id];
  return {
    telephone: o.phone.replace(/\s/g, ""),
    hasMap: o.mapsUrl,
    sameAs: [...o.social.map((s) => s.url), ...o.listings],
    address: {
      "@type": "PostalAddress",
      streetAddress: o.street,
      postalCode: o.postalCode,
      addressLocality: o.locality,
      ...(o.region ? { addressRegion: o.region } : {}),
      addressCountry: o.countryCode,
    },
    geo: { "@type": "GeoCoordinates", latitude: o.latitude, longitude: o.longitude },
    latitude: o.latitude,
    longitude: o.longitude,
  };
}

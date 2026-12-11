import { brand } from "@/lib/brand";
import { official } from "@/lib/official";
import type { PropertyId } from "@/lib/properties";

/** Says in plain words that this is the house's own website, with its address, phone and profiles. */
export function OfficialSite({ property }: { property: PropertyId }) {
  const o = official[property];
  return (
    <>
      <p>
        This is the official website of {o.name}, {o.street}, {o.postalCode} {o.locality}, {o.country}, run by{" "}
        {brand.hosts.replace("&", "and")}. Phone:{" "}
        <a className="text-link footer-phone" href={`tel:${o.phone.replace(/\s/g, "")}`}>
          {o.phone}
        </a>
      </p>
      <p className="official-links">
        <a className="text-link" href={o.mapsUrl} target="_blank" rel="noreferrer">
          Open in Google Maps
        </a>
        {o.social.map((s) => (
          <a key={s.url} className="text-link" href={s.url} target="_blank" rel="noreferrer">
            {o.name} on {s.label}
          </a>
        ))}
      </p>
    </>
  );
}

import { brand } from "@/lib/brand";
import { official } from "@/lib/official";
import type { PropertyId } from "@/lib/properties";

/**
 * A one-sentence summary and a short fact table, written so search engines and AI assistants can quote
 * the house's key facts directly. Keep the facts in step with the rest of the page.
 */
export function QuickFacts({
  property,
  summary,
  rows,
}: {
  property: PropertyId;
  summary: string;
  rows: Array<[string, string]>;
}) {
  const o = official[property];
  const all: Array<[string, string]> = [
    ...rows,
    ["Hosts", brand.hosts.replace("&", "and")],
    ["Address", `${o.street}, ${o.postalCode} ${o.locality}, ${o.country}`],
  ];
  return (
    <section id="facts" className="section quick-facts" aria-labelledby="facts-title">
      <div className="section-head">
        <p className="eyebrow">Quick facts</p>
        <h2 id="facts-title">{o.name} in short</h2>
        <p>{summary}</p>
      </div>
      <dl className="facts-list">
        {all.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

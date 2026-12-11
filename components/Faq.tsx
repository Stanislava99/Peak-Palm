export type FaqItem = { question: string; answer: string };

/** "Before you book" questions, plus matching FAQPage structured data built from the same list. */
export function Faq({
  items,
  summary,
  facts,
}: {
  items: FaqItem[];
  /** One plain sentence about the house, easy for search engines and AI answers to quote. */
  summary?: string;
  /** A few key facts at a glance, shown above the questions. */
  facts?: Array<[string, string]>;
}) {
  return (
    <section id="faq" className="section faq">
      <div className="section-head">
        <p className="eyebrow">Questions</p>
        <h2>Before you book</h2>
        {summary ? <p>{summary}</p> : null}
      </div>
      {facts?.length ? (
        <dl className="faq-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="faq-list">
        {items.map((item) => (
          <details key={item.question}>
            <summary>{item.question}</summary>
            <p>{item.answer}</p>
          </details>
        ))}
      </div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: items.map((item) => ({
              "@type": "Question",
              name: item.question,
              acceptedAnswer: { "@type": "Answer", text: item.answer },
            })),
          }),
        }}
      />
    </section>
  );
}

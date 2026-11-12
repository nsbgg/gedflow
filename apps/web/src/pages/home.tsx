import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { SiteFooter, SiteHeader } from "../components/site-chrome";

const familyMembers = [
  { id: "homer", name: "Homer Simpson", role: "Parent", gender: "male" },
  { id: "marge", name: "Marge Simpson", role: "Parent", gender: "female" },
  { id: "bart", name: "Bart Simpson", role: "Child", gender: "male" },
  { id: "lisa", name: "Lisa Simpson", role: "Child", gender: "female" },
];

function MapPersonIcon() {
  return (
    <svg className="home-map-person-icon" viewBox="0 0 512 512" aria-hidden="true">
      <path d="M256 288c79.5 0 144-64.5 144-144S335.5 0 256 0 112 64.5 112 144s64.5 144 144 144zm128 32h-55.1c-22.2 10.2-46.9 16-72.9 16s-50.6-5.8-72.9-16H128C57.3 320 0 377.3 0 448v16c0 26.5 21.5 48 48 48h416c26.5 0 48-21.5 48-48v-16c0-70.7-57.3-128-128-128z" />
    </svg>
  );
}

function InlineFamilyGraph() {
  return (
    <span className="home-title-graph" data-ui="inline-family-graph" aria-hidden="true">
      <svg viewBox="0 0 280 112" fill="none">
        <path d="M77 34h126M140 34v39M62 73h156M62 73v21m156-21v21" />
        <rect x="14" y="14" width="63" height="40" rx="5" />
        <rect x="203" y="14" width="63" height="40" rx="5" />
        <rect x="30" y="80" width="63" height="27" rx="5" />
        <rect x="187" y="80" width="63" height="27" rx="5" />
        <circle cx="45" cy="34" r="7" /><circle cx="234" cy="34" r="7" />
        <circle cx="49" cy="93" r="5" /><circle cx="204" cy="93" r="5" />
      </svg>
    </span>
  );
}

function FamilyGraphPreview() {
  const [activePerson, setActivePerson] = useState<string | null>("bart");
  const isParentSelected = activePerson === "homer" || activePerson === "marge";
  const directPaths = isParentSelected
    ? [
        { id: "partner", d: "M193 67h214" },
        { id: "homer-child", d: "M300 67v97H150v79" },
        { id: "marge-child", d: "M300 67v97H450v79" },
      ]
    : activePerson
    ? [
        { id: `${activePerson}-parent`, d: activePerson === "bart" ? "M300 67v97H150v79" : "M300 67v97H450v79" },
        { id: "partner", d: "M193 67h214" },
      ]
    : [];
  const secondaryPaths = isParentSelected
    ? []
    : activePerson
    ? [{ id: `${activePerson === "bart" ? "lisa" : "bart"}-sibling`, d: activePerson === "bart" ? "M300 164H450v79" : "M300 164H150v79" }]
    : [];
  const paths = [
    { id: "partner", d: "M193 67h214" },
    { id: "parent-branch", d: "M300 67v97" },
    { id: "children-bus", d: "M150 164h300" },
    { id: "homer-child", d: "M150 164v79" },
    { id: "marge-child", d: "M450 164v79" },
  ];

  return (
    <div className="home-family-map" data-ui="family-graph-preview">
      <div className="home-map-topline">
        <span>The Simpsons</span>
        <span>Choose a person to highlight</span>
      </div>
      <div className="home-map-plot">
        <svg className="home-map-links" viewBox="0 0 600 330" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <filter id="home-relationship-glow" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          {paths.map((path) => <path className={`home-map-link${path.id === "partner" ? " home-map-link-partner" : ""}`} key={path.id} d={path.d} />)}
          <g key={activePerson} className="home-map-highlight-layer" pointerEvents="none">
            {secondaryPaths.map((path) => <path className="home-map-link relationship-related-secondary" key={path.id} d={path.d} />)}
            {directPaths.map((path) => (
              <g key={path.id}>
                <path id={`home-highlight-${path.id}`} className={`home-map-link relationship-related${path.id === "partner" ? " home-map-link-partner" : ""}`} d={path.d} />
                <circle className="home-map-highlight-light" r="4.5" filter="url(#home-relationship-glow)">
                  <animateMotion dur="2.2s" repeatCount="indefinite" rotate="auto">
                    <mpath href={`#home-highlight-${path.id}`} />
                  </animateMotion>
                  <animate attributeName="r" values="3.5;6.5;3.5" dur="1.1s" repeatCount="indefinite" />
                </circle>
              </g>
            ))}
          </g>
        </svg>
        <div className="home-map-members">
          {familyMembers.map((person) => (
            <button
              className={`home-map-person home-map-person-${person.gender}${activePerson === person.id ? " is-active" : ""}`}
              type="button"
              key={person.id}
              aria-pressed={activePerson === person.id}
              onClick={() => setActivePerson((selected) => selected === person.id ? null : person.id)}
            >
              <MapPersonIcon />
              <span className="home-map-person-copy"><strong>{person.name}</strong><small>{person.role}</small></span>
            </button>
          ))}
        </div>
      </div>
      <div className="home-map-caption">A partner link joins the parents; a shared family link connects their children.</div>
    </div>
  );
}

function FormatPreview() {
  return (
    <div className="home-format-file" data-ui="gedflow-file-preview" aria-label="Example GedFlow JSON file header">
      <div className="home-format-file-top"><span>Simpsons family.gedflow.json</span><span>GedFlow JSON · v3</span></div>
      <pre><code>{`{
  "format": "gedflow",
  "version": 3,
  "about": {
    "application": "GedFlow",
    "format": "GedFlow JSON",
    "description": "An open JSON format for family trees…",
    "website": "https://example.com/gedflow/"
  },
  "tree": { "title": "The Simpsons" },
  "people": [ … ],
  "relationships": [ … ],
  "images": [ … ]
}`}</code></pre>
    </div>
  );
}

function HistoryPreview() {
  return (
    <div className="home-history-preview" data-ui="revision-history-preview">
      <div className="home-history-heading"><span>Tree history</span><span>Example revisions</span></div>
      <ol>
        <li><span className="home-history-mark" /><div><strong>Person details updated</strong><small>Marge Simpson · just now</small></div><span className="home-history-revision">#18</span></li>
        <li><span className="home-history-mark" /><div><strong>Relationship changed</strong><small>Homer and Bart · earlier</small></div><span className="home-history-revision">#17</span></li>
        <li><span className="home-history-mark" /><div><strong>Family tree imported</strong><small>GEDCOM file · earlier</small></div><span className="home-history-revision">#16</span></li>
      </ol>
      <p>Review changes and restore a previous version.</p>
    </div>
  );
}

export default function GedFlowHomePage() {
  const [heroWord, setHeroWord] = useState(0);

  useEffect(() => {
    const elements = document.querySelectorAll<HTMLElement>("[data-home-reveal]");
    if (!("IntersectionObserver" in window)) {
      elements.forEach((element) => element.classList.add("home-is-visible"));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("home-is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rotate = window.setInterval(() => setHeroWord((word) => (word + 1) % 4), 2400);
    return () => window.clearInterval(rotate);
  }, []);

  return (
    <main className="gedflow-home">
      <SiteHeader />

      <section className="home-hero" aria-labelledby="home-title">
        <h1 id="home-title" data-home-reveal>
          <span className="home-title-line">See your <span className="home-rotating-word" key={heroWord} aria-live="polite">{["Graph", "Family", "Network", "Story"][heroWord]}</span></span>
          <span className="home-title-line home-title-final"><InlineFamilyGraph /><span>take shape</span></span>
        </h1>
        <div className="home-hero-bottom">
          <p data-home-reveal>GedFlow turns family records into a visual tree you can explore, edit, and save.</p>
          <Link className="home-primary-action" data-home-reveal to="/editor">Open editor <span aria-hidden="true">↗</span></Link>
        </div>
      </section>

      <section className="home-chapter home-graph-chapter" id="graph" aria-labelledby="home-graph-title">
        <div className="home-section-copy">
          <h2 id="home-graph-title" data-home-reveal>Family links, in view</h2>
          <p data-home-reveal>Explore partners and parent-child links in one connected family graph. Select a person in the example to see the focus change.</p>
          <Link className="home-text-link" data-home-reveal to="/editor">Open the graph <span aria-hidden="true">↗</span></Link>
        </div>
        <div data-home-reveal><FamilyGraphPreview /></div>
      </section>

      <section className="home-chapter home-format-chapter" id="format" aria-labelledby="home-format-title">
        <div className="home-section-copy">
          <h2 id="home-format-title" data-home-reveal>Keep the family data portable</h2>
          <p data-home-reveal>Import GEDCOM or GedFlow files. A GedFlow export keeps people, relationships, and image references together. You can also include saved positioning with connection paths, revision history, or both; importing the file restores whichever extras it contains. Positioning is on by default for trees with 200 or more people.</p>
          <a className="home-text-link" data-home-reveal href="https://example.com/gedflow/" target="_blank" rel="noreferrer">GedFlow website <span aria-hidden="true">↗</span></a>
          <Link className="home-text-link" data-home-reveal to="/docs/format">Format documentation <span aria-hidden="true">↗</span></Link>
        </div>
        <div data-home-reveal><FormatPreview /></div>
      </section>

      <section className="home-chapter home-history-chapter" id="history" aria-labelledby="home-history-title">
        <div className="home-section-copy">
          <h2 id="home-history-title" data-home-reveal>See how a tree changed</h2>
          <p data-home-reveal>Person and relationship edits become revisions you can review. Restore an earlier version when you need to return to a previous state. Include the history in a GedFlow export to carry those revisions into another import.</p>
          <p className="home-secondary-copy" data-home-reveal>Guest trees stay in this browser. Signed-in accounts can keep trees with the account.</p>
          <Link className="home-text-link" data-home-reveal to="/docs/history">History documentation <span aria-hidden="true">↗</span></Link>
        </div>
        <div data-home-reveal><HistoryPreview /></div>
      </section>

      <section className="home-chapter home-open-source-chapter" aria-labelledby="home-open-source-title">
        <div className="home-open-source-links" data-home-reveal>
          <Link className="home-open-source-card" to="/docs/mcp"><span className="home-open-source-kicker">INTEGRATIONS</span><strong>Connect an MCP client</strong><small>Use private, revocable tokens to read or edit your saved trees.</small><span className="home-open-source-arrow" aria-hidden="true">↗</span></Link>
          <Link className="home-open-source-card" to="/docs/self-hosting"><span className="home-open-source-kicker">SELF-HOSTING</span><strong>Run GedFlow yourself</strong><small>Deploy the web app and API from the public source repository.</small><span className="home-open-source-arrow" aria-hidden="true">↗</span></Link>
        </div>
        <div className="home-section-copy">
          <h2 id="home-open-source-title" data-home-reveal>Open source. Yours to host.</h2>
          <p data-home-reveal>GedFlow is open source. Explore the code, run your own instance, and keep control of where your family data lives.</p>
          <a className="home-text-link home-source-link" data-home-reveal href="https://github.com/nsbgg/gedflow" target="_blank" rel="noreferrer">
            <svg className="home-github-mark" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.33c-2.23.49-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.22.82 1.22.82.71 1.21 1.87.86 2.33.66.07-.52.28-.86.51-1.06-1.78-.2-3.64-.89-3.64-3.96 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.65 7.65 0 0 1 8 4.5c.68 0 1.36.09 2 .27 1.53-1.03 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.08-1.87 3.76-3.65 3.96.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z" /></svg>
            <span>Browse the source on GitHub</span><span aria-hidden="true">↗</span>
          </a>
        </div>
      </section>

      <section className="home-last-call" aria-labelledby="home-last-title">
        <div data-home-reveal>
          <h2 id="home-last-title" data-home-reveal>Start with the names you have</h2>
          <p data-home-reveal>Bring in a GEDCOM file or open the sample family tree.</p>
        </div>
        <Link className="home-primary-action" data-home-reveal to="/editor">Open editor <span aria-hidden="true">↗</span></Link>
      </section>

      <SiteFooter />
    </main>
  );
}

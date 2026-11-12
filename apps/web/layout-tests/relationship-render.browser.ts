import updateLinks from "../src/renderers/view-links";
import type { Tree } from "../src/layout/calculate-tree";
import type { Link } from "../src/layout/create-links";

/** Browser regression: removed relations must leave no persistent highlight. */
export async function checkRemovedRelationshipHighlight(document: Document) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.innerHTML = '<g class="links_view"></g>';
  document.body.append(svg);
  const link = (id: string, x: number) => ({
    id, person_ids: ["parent", "child"], d: [[x, 0], [x, 100]],
    _d: () => [[x, 0], [x, 0]],
  } as Link);
  const tree = (links: Link[]) => ({ graph_links: links, data: [], data_stash: [], show_all_people: true } as unknown as Tree);
  try {
    updateLinks(svg, tree([link("old", 0)]), { transition_time: 0, selected_person_id: "parent" });
    updateLinks(svg, tree([link("new", 200)]), { transition_time: 40, selected_person_id: "parent", redraw_person_ids: ["parent", "child"] });
    await new Promise(resolve => setTimeout(resolve, 160));
    const paths = [...svg.querySelectorAll("path.link")].map(path => path.getAttribute("d"));
    const highlights = [...svg.querySelectorAll("path.relationship-highlight-path")].map(path => path.getAttribute("d"));
    if (paths.length !== 1 || highlights.length !== 1 || highlights[0] !== paths[0]) {
      throw new Error(`Stale relationship geometry: ${JSON.stringify({ paths, highlights })}`);
    }
    return { paths, highlights };
  } finally {
    svg.remove();
  }
}

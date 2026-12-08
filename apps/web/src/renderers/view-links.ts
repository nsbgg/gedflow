import * as d3 from "d3"
import {createLinks} from "../layout/create-links"
import {calculateDelay} from "../handlers/general"
import { ViewProps } from "./view"
import { Tree } from "../layout/calculate-tree"
import { Link } from "../layout/create-links"
import { LinkSelection } from "../types/view"
import { createRelationshipPathStyleResolver, createFocusedOtherLinks, getRelationshipPathDash } from './relationship-path-style'
import {
  getRelationshipHighlightTier,
  getSecondaryBusChildIds,
  getSecondaryRelatedPersonIds,
  shouldHighlightWholeSecondaryBus,
  getRelationshipHighlightAppearance,
  findRelationshipBusBranch,
  type RelationshipPathAppearance,
} from "./relationship-highlights"

export default function updateLinks(svg: SVGElement, tree: Tree, props: ViewProps = {}) {
  const pathStyle = createRelationshipPathStyleResolver(tree.data_stash, props.relationship_types || [])
  const redrawPeople = props.redraw_person_ids ? new Set(props.redraw_person_ids) : null
  const shouldUpdate = (link: Link) => !redrawPeople || Boolean(link.person_ids?.some(id => redrawPeople.has(id)))
  const links_data_dct = tree.graph_links
    ? Object.fromEntries(tree.graph_links.map(link => [link.id, link]))
    : tree.data.reduce((acc: Record<string, Link>, d) => {
      createLinks(d, tree.is_horizontal).forEach(l => acc[l.id] = l)
      return acc
    }, {})
  const links_data: Link[] = Object.values(links_data_dct)
  links_data.push(...createFocusedOtherLinks(tree, links_data, props.relationship_types || []))
  const link: LinkSelection = d3
    .select(svg)
    .select(".links_view")
    .selectAll<SVGPathElement, Link>("path.link")
    .data(links_data, d => d.id)

  if (props.transition_time === undefined) throw new Error('transition_time is undefined')
  const link_exit = link.exit();
  const link_enter = link.enter().append("path").attr("class", "link");
  const link_update = link_enter.merge(link);
  // A relation may reappear while its previous exit animation is still fading.
  link_update.interrupt("op").classed("link-exiting", false);

  if (props.transition_time === 0) {
    link.interrupt("path").interrupt("op");
    link_exit.interrupt("path").interrupt("op");
  }

  link_exit.each(linkExit)
  link_enter.each(linkEnter)
  link_update.filter(shouldUpdate).each(linkUpdate)
  updateDebugCrossings(svg, tree)
  updateRelationshipHighlights(svg, tree, props.selected_person_id ?? null)

  function linkEnter(this: SVGPathElement, d: Link) {
    d3.select(this).attr("fill", "none").attr("stroke", "#fff").attr("stroke-width", 1).style("opacity", 0)
      .attr("stroke-dasharray", d.spouse ? (d.status === 'divorced' ? "7 5" : d.status === 'partnership' ? "2 4" : null) : null)
      .attr("d", createPath(d, true, Boolean(tree.show_all_people)))
  }

  function linkUpdate(this: SVGPathElement, d: Link) {
    const path = d3.select(this).interrupt("path");
    const design = pathStyle(d)
    if (design) {
      this.style.setProperty('--relationship-path-color', design.color!);
      this.style.setProperty('--relationship-path-width', `${design.width}px`);
      path.attr('stroke-linecap', 'round');
    } else {
      this.style.removeProperty('--relationship-path-color');
      this.style.removeProperty('--relationship-path-width');
      path.attr('stroke-linecap', null);
    }
    const delay = props.initial ? calculateDelay(tree, d, props.transition_time!) : 0
    const nextPath = createPath(d, false, Boolean(tree.show_all_people))
    const nextDash = design ? getRelationshipPathDash(design)
      : d.spouse ? (d.status === 'divorced' ? "7 5" : d.status === 'partnership' ? "2 4" : null) : null
    // Keep source appearance separate from selection overrides, including during geometry transitions.
    path.attr('data-relationship-dash', nextDash).attr('data-relationship-width', design?.width || 1)
      .attr('data-relationship-cap', design ? 'round' : 'butt').attr('stroke-dasharray', nextDash)
    if (path.attr("d") === nextPath && path.style("opacity") === "1") return
    if (props.transition_time === 0) path.attr("d", nextPath).style("opacity", 1)
    else path.transition('path').duration(props.transition_time!).delay(delay).attr("d", nextPath).style("opacity", 1)
  }

  function linkExit(this: SVGPathElement, d: unknown | Link) {
    const path = d3.select(this).classed("link-exiting", true);
    if (props.transition_time === 0) { path.remove(); return }
    path.transition('op').duration(800).style("opacity", 0)
    path.transition('path').duration(props.transition_time!).attr("d", createPath(d as Link, true, Boolean(tree.show_all_people)))
      .on("end", () => path.remove())
  }

}

function createPath(d: Link, is_: boolean = false, orthogonal = false) {
  const line = d3.line().curve(d3.curveMonotoneY)
  const lineCurve = d3.line().curve(d3.curveBasis)
  const straightLine = d3.line().curve(d3.curveLinear)
  const path_data: [number, number][] = is_ ? d._d() : d.d

  if (orthogonal) return straightLine(path_data)
  if (!d.curve) return line(path_data)
  else return lineCurve(path_data)
}

function updateDebugCrossings(svg: SVGElement, tree: Tree) {
  const linksView = d3.select(svg).select<SVGGElement>(".links_view")
  const page = svg.closest<HTMLElement>(".family-tree-page")
  if (page) {
    let counter = page.querySelector<HTMLElement>(".debug-crossing-counter")
    if (!counter) {
      counter = document.createElement("div")
      counter.className = "debug-crossing-counter"
      counter.setAttribute("role", "status")
      counter.setAttribute("aria-live", "polite")
      page.appendChild(counter)
    }
    counter.textContent = `Crossings: ${tree.debug_crossings?.length ?? 0}`
  }
  linksView.selectAll("g.debug-crossings, g.debug-family-junctions").remove()
  const groupPoints = (points: Array<[number, number]>) => {
    const grouped = new Map<string, { point: [number, number]; count: number }>()
    for (const point of points) {
      const key = `${Math.round(point[0] * 1000)}:${Math.round(point[1] * 1000)}`
      const marker = grouped.get(key)
      if (marker) marker.count += 1
      else grouped.set(key, { point, count: 1 })
    }
    return [...grouped.values()]
  }
  if (tree.debug_crossings?.length) {
    const layer = linksView.append("g").attr("class", "debug-crossings").attr("pointer-events", "none")
    const markers = layer.selectAll<SVGGElement, { point: [number, number]; count: number }>("g.debug-crossing-marker")
      .data(groupPoints(tree.debug_crossings))
      .enter()
      .append("g")
      .attr("class", "debug-crossing-marker")
      .attr("transform", marker => `translate(${marker.point[0]},${marker.point[1]})`)
    markers.append("circle")
      .attr("class", "debug-crossing-point")
      .attr("r", 6)
      .attr("fill", "#ff3030")
      .attr("stroke", "#fff")
      .attr("stroke-width", 1.5)
    markers.filter(marker => marker.count > 1)
      .append("text")
      .attr("class", "debug-crossing-count")
      .attr("x", 8)
      .attr("y", -7)
      .attr("fill", "#ff7777")
      .attr("stroke", "#202020")
      .attr("stroke-width", 2.5)
      .attr("paint-order", "stroke")
      .attr("font-size", 12)
      .attr("font-weight", 700)
      .text(marker => `×${marker.count}`)
  }
  if (tree.debug_family_junctions?.length) {
    const uniquePoints = groupPoints(tree.debug_family_junctions).map(marker => marker.point)
    const layer = linksView.append("g").attr("class", "debug-family-junctions").attr("pointer-events", "none")
    layer.selectAll<SVGCircleElement, [number, number]>("circle.debug-family-junction-point")
      .data(uniquePoints)
    .enter()
    .append("circle")
      .attr("class", "debug-family-junction-point")
    .attr("cx", point => point[0])
    .attr("cy", point => point[1])
      .attr("r", 4)
      .attr("fill", "#39a9ff")
    .attr("stroke", "#fff")
      .attr("stroke-width", 1)
  }
}

/** Highlight relationship paths and animate a light from the selected person. */
export function updateRelationshipHighlights(svg: SVGElement, tree: Tree, selectedPersonId: string | null) {
  const linksView = d3.select(svg).select<SVGGElement>(".links_view")
  const currentLinkIds = tree.graph_links ? new Set(tree.graph_links.map(link => link.id)) : null
  const baseLinks = linksView.selectAll<SVGPathElement, Link>("path.link")
    .filter(function(d) { return currentLinkIds ? currentLinkIds.has(d.id) || (d.kind === 'other' && !this.classList.contains('link-exiting')) : !this.classList.contains("link-exiting") })
  const secondaryPersonIds = selectedPersonId
    ? getSecondaryRelatedPersonIds(tree, selectedPersonId)
    : new Set<string>()
  const isSelectedChildBus = (d: Link) =>
    d.kind === "bus" && Boolean(selectedPersonId && d.highlight_paths?.[selectedPersonId])
  const isDirectlyRelated = (d: Link) => {
    if (getRelationshipHighlightTier(d, selectedPersonId, secondaryPersonIds) !== "direct") return false
    // Keep the original shared bus visible when a child is selected. Only its
    // child-specific overlay is highlighted in that case. When a parent is
    // selected, the complete bus represents that parent's children relation.
    return d.kind === "bus" ? !isSelectedChildBus(d) : true
  }
  const isSecondarilyRelated = (d: Link) => {
    if (getRelationshipHighlightTier(d, selectedPersonId, secondaryPersonIds) !== "secondary") return false
    // A secondary bus is drawn by the relevant child segment unless a
    // secondary relative is one of that family's parents, in which case the
    // complete bus represents their relationship to the children.
    return d.kind !== "bus" || !d.highlight_paths || shouldHighlightWholeSecondaryBus(d, selectedPersonId, secondaryPersonIds)
  }
  const original = new Map<Link, RelationshipPathAppearance>();
  baseLinks.each(function(d) {
    original.set(d, { width: Number(this.getAttribute('data-relationship-width')) || 1,
      dash: this.getAttribute('data-relationship-dash'), cap: this.getAttribute('data-relationship-cap') || 'butt' });
  });
  const appearance = (d: Link, tier: 'direct' | 'secondary' | 'none', childId?: string) => {
    // A shared bus may be neutral while its individual child branches have distinct designs.
    const branch = childId && d.kind === 'bus' ? findRelationshipBusBranch(d, baseLinks.data(), childId) : undefined;
    return getRelationshipHighlightAppearance(original.get(branch || d)!, tier);
  };
  baseLinks
    .classed("relationship-related", isDirectlyRelated)
    .classed("relationship-related-secondary", isSecondarilyRelated)
    .each(function(d) {
      const style = appearance(d, isDirectlyRelated(d) ? 'direct' : isSecondarilyRelated(d) ? 'secondary' : 'none');
      d3.select(this).attr('stroke-dasharray', style.dash).attr('stroke-linecap', style.cap)
        .style('--relationship-highlight-width', `${style.width}px`);
    });
  linksView.selectAll("g.relationship-highlight-layer, g.relationship-secondary-highlight-layer").remove()
  if (!selectedPersonId) return

  const secondaryBusSegments = baseLinks.data().flatMap(d =>
    getSecondaryBusChildIds(d, selectedPersonId, secondaryPersonIds)
      .flatMap(personId => { const path = d.highlight_paths?.[personId]; return path ? [{ personId, path, style: appearance(d, 'secondary', personId) }] : []; }))

  if (secondaryBusSegments.length > 0) {
    const secondaryLayer = linksView.append("g")
      .attr("class", "relationship-secondary-highlight-layer")
      .attr("pointer-events", "none")
    secondaryLayer.selectAll<SVGPathElement, typeof secondaryBusSegments[number]>("path.relationship-secondary-highlight-path")
      .data(secondaryBusSegments)
      .enter()
      .append("path")
      .attr("class", "relationship-secondary-highlight-path")
      .attr("data-person-id", segment => segment.personId)
      .attr("d", segment => segment.path)
      .attr("fill", "none")
      .attr('stroke-dasharray', segment => segment.style.dash)
      .style('stroke-linecap', segment => segment.style.cap)
      .style('--relationship-highlight-width', segment => `${segment.style.width}px`)
  }

  const related = baseLinks.filter(d => {
    return isDirectlyRelated(d) || isSelectedChildBus(d)
  })
  if (related.empty()) return
  const layer = linksView.append("g").attr("class", "relationship-highlight-layer").attr("pointer-events", "none")
  const defs = d3.select(svg).select("defs").empty() ? d3.select(svg).append("defs") : d3.select(svg).select("defs")
  if (defs.select("#relationship-highlight-glow").empty()) {
    const filter = defs.append("filter").attr("id", "relationship-highlight-glow").attr("x", "-50%").attr("y", "-50%").attr("width", "200%").attr("height", "200%")
    filter.append("feGaussianBlur").attr("stdDeviation", "3").attr("result", "blur")
    const merge = filter.append("feMerge")
    merge.append("feMergeNode").attr("in", "blur")
    merge.append("feMergeNode").attr("in", "SourceGraphic")
  }

  related.each(function(d, index) {
    // Keep the original shared bus visible, but animate only the segment
    // between the selected person's parent vertical and child vertical.
    const pathData = isSelectedChildBus(d)
      ? d.highlight_paths?.[selectedPersonId]
      // The rendered path may still have its previous geometry while its
      // D3 transition is running. Read from the new layout datum instead, or
      // a freshly-created highlight can be left behind on the old route.
      : createPath(d, false, Boolean(tree.show_all_people))
    if (!pathData) return
    const pathId = `relationship-highlight-path-${index}`
    const group = layer.append("g").attr("class", "relationship-highlight")
    const style = appearance(d, 'direct', isSelectedChildBus(d) ? selectedPersonId : undefined);
    group.append("path")
      .attr("id", pathId).attr("class", "relationship-highlight-path")
      .attr("d", pathData).attr("fill", "none")
      .attr("stroke", "#c7f56a").attr("stroke-width", style.width)
      .attr('stroke-dasharray', style.dash)
      .attr("stroke-linecap", style.cap).attr("stroke-linejoin", "round")
      // Keep the relationship line crisp and visibly green. The glow is
      // reserved for the animated point, otherwise the filtered stroke can
      // visually wash out against the white base relation.
      .attr("opacity", 1)
    const light = group.append("circle").attr("class", "relationship-highlight-light")
      .attr("r", 4.5).attr("fill", "#efffc2")
      .attr("filter", "url(#relationship-highlight-glow)")
    const motion = light.append("animateMotion").attr("dur", "2.2s")
      .attr("repeatCount", "indefinite").attr("rotate", "auto")
    motion.append("mpath").attr("href", `#${pathId}`)
    light.append("animate").attr("attributeName", "r")
      .attr("values", "3.5;6.5;3.5").attr("dur", "1.1s").attr("repeatCount", "indefinite")
  })
}

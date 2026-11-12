import * as d3 from "d3"
import {createLinks} from "../layout/create-links"
import {calculateDelay} from "../handlers/general"
import { ViewProps } from "./view"
import { Tree } from "../layout/calculate-tree"
import { Link } from "../layout/create-links"
import { LinkSelection } from "../types/view"

export default function updateLinks(svg: SVGElement, tree: Tree, props: ViewProps = {}) {
  const links_data_dct = tree.show_all_people && tree.graph_links
    ? Object.fromEntries(tree.graph_links.map(link => [link.id, link]))
    : tree.data.reduce((acc: Record<string, Link>, d) => {
      createLinks(d, tree.is_horizontal).forEach(l => acc[l.id] = l)
      return acc
    }, {})
  const links_data: Link[] = Object.values(links_data_dct)
  const link: LinkSelection = d3
    .select(svg)
    .select(".links_view")
    .selectAll<SVGPathElement, Link>("path.link")
    .data(links_data, d => d.id)

  if (props.transition_time === undefined) throw new Error('transition_time is undefined')
  const link_exit = link.exit();
  const link_enter = link.enter().append("path").attr("class", "link");
  const link_update = link_enter.merge(link);

  link_exit.each(linkExit)
  link_enter.each(linkEnter)
  link_update.each(linkUpdate)
  updateRelationshipHighlights(svg, tree, props.selected_person_id ?? null)

  function linkEnter(this: SVGPathElement, d: Link) {
    d3.select(this).attr("fill", "none").attr("stroke", "#fff").attr("stroke-width", 1).style("opacity", 0)
      .attr("stroke-dasharray", d.spouse ? (d.status === 'divorced' ? "7 5" : d.status === 'partnership' ? "2 4" : null) : null)
      .attr("d", createPath(d, true, Boolean(tree.show_all_people)))
  }

  function linkUpdate(this: SVGPathElement, d: Link) {
    const path = d3.select(this);
    const delay = props.initial ? calculateDelay(tree, d, props.transition_time!) : 0
    path.transition('path').duration(props.transition_time!).delay(delay).attr("d", createPath(d, false, Boolean(tree.show_all_people))).attr("stroke-dasharray", d.spouse ? (d.status === 'divorced' ? "7 5" : d.status === 'partnership' ? "2 4" : null) : null).style("opacity", 1)
  }

  function linkExit(this: SVGPathElement, d: unknown | Link) {
    const path = d3.select(this);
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

/** Highlight relationship paths and animate a light from the selected person. */
export function updateRelationshipHighlights(svg: SVGElement, tree: Tree, selectedPersonId: string | null) {
  const linksView = d3.select(svg).select<SVGGElement>(".links_view")
  const baseLinks = linksView.selectAll<SVGPathElement, Link>("path.link")
  const isSelectedChildBus = (d: Link) =>
    d.kind === "bus" && Boolean(selectedPersonId && d.highlight_paths?.[selectedPersonId])
  const isRelated = (d: Link) => {
    if (!selectedPersonId || !d.person_ids?.includes(selectedPersonId)) return false
    // Keep the original shared bus visible when a child is selected. Only its
    // child-specific overlay is highlighted in that case. When a parent is
    // selected, the complete bus represents that parent's children relation.
    return d.kind === "bus" ? !isSelectedChildBus(d) : true
  }
  baseLinks.classed("relationship-related", isRelated)
  linksView.selectAll("g.relationship-highlight-layer").remove()
    if (!selectedPersonId) return

  const related = baseLinks.filter(d => {
    if (!d.person_ids?.includes(selectedPersonId)) return false
    return isRelated(d) || isSelectedChildBus(d)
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
      : d3.select(this).attr("d")
    if (!pathData) return
    const pathId = `relationship-highlight-path-${index}`
    const group = layer.append("g").attr("class", "relationship-highlight")
    group.append("path")
      .attr("id", pathId).attr("class", "relationship-highlight-path")
      .attr("d", pathData).attr("fill", "none").attr("pathLength", 1)
      .attr("stroke", "#c7f56a").attr("stroke-width", 4)
      .attr("stroke-linecap", "round").attr("stroke-linejoin", "round")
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

import * as d3 from "d3"
import type { Tree } from "../layout/calculate-tree"
import type { TreeDatum } from "../types/treeData"
import { formatGenealogyDate } from "../utils/date-format"

type RendererProps = { transition_time?: number }

const palette = ["#0f766e", "#1d4ed8", "#7c3aed", "#be185d"]

function displayName(d: TreeDatum) {
  const person = (d.data as any).data || d.data as any
  const clean = (value: unknown) => String(value || "").split("/").join("").replace(/\s+/g, " ").trim()
  const name = clean(`${person["first name"] || person.firstName || ""} ${person["last name"] || person.lastName || ""}`)
  return name || clean(person.label) || clean(person.name) || person.id
}

/**
 * Render the exact planarFamily result produced by the bundled Observable
 * family-graph code.  The focused F3 renderer remains responsible for the
 * normal ancestor view; this renderer is deliberately only used for the
 * all-person view.
 */
export default function updateObservableFamilyView(svg: SVGElement, tree: Tree, Card: any, _props: RendererProps = {}) {
  const layout = tree.observable_layout
  if (!layout) return false

  const root = d3.select(svg)
  const canvas = svg.closest("#f3Canvas") as HTMLElement | null
  const htmlSvg = canvas?.querySelector<HTMLElement>("#htmlSvg")
  if (htmlSvg) {
    htmlSvg.style.display = "none"
    const htmlCards = htmlSvg.querySelector(".cards_view")
    if (htmlCards) htmlCards.replaceChildren()
  }

  root.select(".links_view").selectAll("*").remove()
  root.select(".cards_view").selectAll("*").remove()
  let view = root.select<SVGGElement>(".view").select<SVGGElement>("g.observable_family_view")
  if (view.empty()) view = root.select<SVGGElement>(".view").append("g").attr("class", "observable_family_view")
  view.selectAll("*").remove()

  // Observable's notebook uses a light canvas and keeps all geometry in the
  // same coordinate system as planarFamily.
  root.style("background", "#f8fafc")
  view.append("rect")
    .attr("class", "observable-background")
    .attr("x", 0).attr("y", 0)
    .attr("width", layout.width).attr("height", layout.height)
    .attr("fill", "#f8fafc")

  const paths = (layout.paths || []) as Array<any>
  view.append("g").attr("class", "observable-paths")
    .selectAll("path")
    .data(paths, (_d: any, i: number) => `${_d.family || "path"}-${_d.kind || "relation"}-${i}`)
    .join("path")
    .attr("d", (d: any) => d.d)
    .attr("fill", "none")
    .attr("stroke", (d: any) => d.kind === "partner" ? "#64748b" : "#94a3b8")
    .attr("stroke-width", 1.8)
    .attr("stroke-dasharray", (d: any) => d.status === "divorced" ? "7 5" : d.status === "partnership" ? "2 4" : null)
    .attr("stroke-linejoin", "round")
    .attr("stroke-linecap", "round")

  view.append("g").attr("class", "observable-unions")
    .selectAll("circle")
    .data((layout.unions || []) as Array<any>)
    .join("circle")
    .attr("cx", (d: any) => d.x)
    .attr("cy", (d: any) => d.y)
    .attr("r", 3.5)
    .attr("fill", "#475569")

  const byId = new Map(tree.data.map(d => [d.data.id, d]))
  const nodeLayer = view.append("g").attr("class", "observable-nodes")
  nodeLayer.selectAll<SVGGElement, any>("g.observable-node")
    .data((layout.nodes || []).map((node: any) => ({ node, datum: byId.get(node.id) })).filter((entry: any) => entry.datum))
    .join("g")
    .attr("class", "observable-node")
    .attr("data-id", (entry: any) => entry.node.id)
    .attr("transform", (entry: any) => `translate(${entry.node.x - 82},${entry.node.y - 27})`)
    .attr("tabindex", 0)
    .attr("role", "button")
    .style("cursor", "pointer")
    .each(function(entry: any) {
      const group = d3.select(this)
      const datum = entry.datum as TreeDatum
      const name = displayName(datum)
      const person = (datum.data as any).data || datum.data as any
      const birth = formatGenealogyDate(String(person.birth || person.birthday || person["birth date"] || ""))
      const shortName = name.length > 24 ? `${name.slice(0, 23)}…` : name
      group.append("rect").attr("width", 164).attr("height", 54).attr("rx", 8)
        .attr("fill", palette[(entry.node.rank || 0) % palette.length])
      group.append("text").attr("x", 12).attr("y", 23).attr("fill", "#fff")
        .attr("font-size", 12).attr("font-weight", 600).text(shortName)
      group.append("text").attr("x", 12).attr("y", 41).attr("fill", "#e2e8f0")
        .attr("font-size", 10).text(String(birth || entry.node.id).slice(0, 27))
      group.append("title").text(`${name} (${entry.node.id})${birth ? ` · ${birth}` : ""}`)
    })
    .on("click", function(event: MouseEvent, entry: any) {
      event.stopPropagation()
      if (Card?.onCardClick) Card.onCardClick(event, entry.datum)
    })
    .on("keydown", function(event: KeyboardEvent, entry: any) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        if (Card?.onCardClick) Card.onCardClick(event, entry.datum)
      }
    })

  return true
}

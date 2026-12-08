import type { Data, Datum } from "../types/data";
import type { TreeDatum } from "../types/treeData";
import type { Link } from "./create-links";
import type { Tree } from "./calculate-tree";

export type LayoutOptions = {
  main_id: string;
  show_all_people: boolean;
  layout_mode: "detailed" | "fast";
  ancestry_depth: number;
  progeny_depth: number;
  node_separation: number;
  level_separation: number;
  fallback_to_fast: boolean;
  /** Quality limit only; never substitutes a cached graph for calculation. */
  max_crossings?: number;
};

type Ref = string | string[] | undefined;
type NodeDto = {
  personId: string;
  transientPerson?: Datum;
  x: number; y: number; depth: number;
  parent?: Ref; children?: Ref; parents?: Ref; spouses?: Ref;
  spouse?: Ref; coparent?: Ref; tid?: string; sx?: number; sy?: number;
  psx?: number; psy?: number; exiting?: boolean; added?: boolean;
  all_rels_displayed?: boolean; unrelated?: boolean; duplicate?: number;
  is_ancestry?: boolean; sibling?: boolean; is_private?: boolean;
  _ignore_spouses?: string[];
};
type LinkDto = Omit<Link, "source" | "target" | "_d"> & {
  source: Ref; target: Ref; emptyPath: [number, number][];
};
export type LayoutTreeDto = {
  nodes: NodeDto[]; links: LinkDto[];
  dim: Tree["dim"]; main_id: string; is_horizontal: boolean;
  show_all_people?: boolean; debug_crossings?: Array<[number, number]>;
  debug_family_junctions?: Array<[number, number]>;
};

export function isCompatibleLayoutTree(value: unknown, sourceData: Data): value is LayoutTreeDto {
  if (!value || typeof value !== "object") return false;
  const layout = value as Partial<LayoutTreeDto>;
  if (!Array.isArray(layout.nodes) || !Array.isArray(layout.links) || !layout.dim || !layout.main_id) return false;
  if (![layout.dim.width, layout.dim.height, layout.dim.x_off, layout.dim.y_off].every(Number.isFinite)) return false;
  const sourceIds = new Set(sourceData.map(person => person.id));
  const nodeIds = new Set<string>();
  for (const node of layout.nodes) {
    if (!node || typeof node.personId !== "string" || nodeIds.has(node.personId)
      || ![node.x, node.y, node.depth].every(Number.isFinite)
      || (!sourceIds.has(node.personId) && node.transientPerson?.id !== node.personId)) return false;
    nodeIds.add(node.personId);
  }
  if (!nodeIds.has(layout.main_id)) return false;
  const validRef = (ref: Ref) => ref === undefined || (typeof ref === "string" ? nodeIds.has(ref) : Array.isArray(ref) && ref.every(id => nodeIds.has(id)));
  for (const node of layout.nodes) if (![node.parent, node.children, node.parents, node.spouses, node.spouse, node.coparent].every(validRef)) return false;
  for (const link of layout.links) {
    if (!link || link.source === undefined || link.target === undefined || !validRef(link.source) || !validRef(link.target) || !Array.isArray(link.emptyPath)
      || !link.emptyPath.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) return false;
  }
  return true;
}

const ids = (value: TreeDatum | TreeDatum[] | undefined): Ref =>
  Array.isArray(value) ? value.map(item => item.data.id) : value?.data.id;

export function serializeLayoutTree(tree: Tree, links: Link[], sourceData: Data = tree.data_stash): LayoutTreeDto {
  const sourceIds = new Set(sourceData.map(person => person.id));
  return {
    nodes: tree.data.map(node => ({
      personId: node.data.id, ...(sourceIds.has(node.data.id) ? {} : { transientPerson: node.data }),
      x: node.x, y: node.y, depth: node.depth,
      parent: ids(node.parent), children: ids(node.children), parents: ids(node.parents),
      spouses: ids(node.spouses), spouse: ids(node.spouse), coparent: ids(node.coparent),
      tid: node.tid, sx: node.sx, sy: node.sy, psx: node.psx, psy: node.psy,
      exiting: node.exiting, added: node.added, all_rels_displayed: node.all_rels_displayed,
      unrelated: node.unrelated, duplicate: node.duplicate, is_ancestry: node.is_ancestry,
      sibling: node.sibling, is_private: node.is_private, _ignore_spouses: node._ignore_spouses,
    })),
    links: links.map(link => ({
      d: link.d, curve: link.curve, id: link.id, depth: link.depth,
      is_ancestry: link.is_ancestry, source: ids(link.source), target: ids(link.target),
      spouse: link.spouse, status: link.status, person_ids: link.person_ids,
      kind: link.kind, family_id: link.family_id, child_id: link.child_id, highlight_paths: link.highlight_paths,
      emptyPath: link._d(),
    })),
    dim: tree.dim, main_id: tree.main_id, is_horizontal: tree.is_horizontal,
    show_all_people: tree.show_all_people, debug_crossings: tree.debug_crossings,
    debug_family_junctions: tree.debug_family_junctions,
  };
}

export function hydrateLayoutTree(dto: LayoutTreeDto, sourceData?: Data): Tree {
  const dataById = new Map(sourceData?.map(person => [person.id, person]));
  const dtoById = new Map(dto.nodes.map(node => [node.personId, node]));
  const nodes = new Map<string, TreeDatum>();
  for (const item of dto.nodes) {
    const person = dataById.get(item.personId) || item.transientPerson;
    if (person) nodes.set(item.personId, { ...item, data: person } as TreeDatum);
  }
  const resolve = (ref: Ref): TreeDatum | TreeDatum[] | undefined => {
    if (Array.isArray(ref)) return ref.map(id => nodes.get(id)).filter((item): item is TreeDatum => Boolean(item));
    return ref ? nodes.get(ref) : undefined;
  };
  for (const [id, item] of nodes) {
    const source = dtoById.get(id)!;
    item.parent = resolve(source.parent) as TreeDatum | undefined;
    item.children = resolve(source.children) as TreeDatum[] | undefined;
    item.parents = resolve(source.parents) as TreeDatum[] | undefined;
    item.spouses = resolve(source.spouses) as TreeDatum[] | undefined;
    item.spouse = resolve(source.spouse) as TreeDatum | undefined;
    item.coparent = resolve(source.coparent) as TreeDatum | undefined;
  }
  const links = dto.links.map(link => ({
    ...link,
    source: resolve(link.source) as Link["source"],
    target: resolve(link.target) as Link["target"],
    _d: () => link.emptyPath,
  }));
  return {
    data: [...nodes.values()], data_stash: sourceData || [...nodes.values()].map(node => node.data),
    dim: dto.dim, main_id: dto.main_id, is_horizontal: dto.is_horizontal,
    show_all_people: dto.show_all_people, graph_links: links,
    debug_crossings: dto.debug_crossings, debug_family_junctions: dto.debug_family_junctions,
  };
}

export type LayoutRequest = { data?: Data; gedcom?: string; options: LayoutOptions; requestId: string };
export type LayoutResponse = { data: Data; tree: LayoutTreeDto; requestId: string };
export type ImportChoiceResponse = {
  choiceRequired: true;
  reason: "threshold" | "detailed-failed";
  data: Data;
  mainId: string;
  people: number;
  maxPartners: number;
  maxConnections: number;
};

export function isDatumArray(value: unknown): value is Data {
  return Array.isArray(value) && value.every((person): person is Datum =>
    Boolean(person && typeof person === "object" && typeof (person as Datum).id === "string" && (person as Datum).data && (person as Datum).rels));
}

import { createCrossingAccelerator, type CrossingAccelerator } from "./gpu/crossing-accelerator";
import { createRouteCounter } from "./native/route-counter";
import { hasOnlyRemovedRelationships, hasOnlyChangedPartners } from "./layout-changes";

let accelerator: Promise<CrossingAccelerator> | undefined;
let routeCounter: ReturnType<typeof createRouteCounter> | undefined;
// Keep the runtime worker boundary independent of the frontend TS project.
type Data = Array<Record<string, any> & {
    id: string;
    rels: { parents: string[]; spouses: string[]; children: string[] };
}>;
type LayoutOptions = {
    main_id: string;
    show_all_people: boolean;
    layout_mode: "detailed" | "fast";
    ancestry_depth: number;
    progeny_depth: number;
    node_separation: number;
    level_separation: number;
    fallback_to_fast: boolean;
    max_crossings?: number;
};
declare var self: Worker;
type WorkerRequest = {
    type: "gedcom";
    requestId: string;
    cancellation?: SharedArrayBuffer;
    text: string;
    options: LayoutOptions;
    importLimits?: { people: number; partners: number; connections: number };
} | {
    type: "layout";
    requestId: string;
    cancellation?: SharedArrayBuffer;
    data: Data;
    previous?: { data: Data; tree: any };
    options: LayoutOptions;
};
self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
    const request = event.data;
    let importedData: Data | undefined;
    let importStats: { people: number; maxPartners: number; maxConnections: number } | undefined;
    let importMainId: string | undefined;
    try {
        const cancelled = request.cancellation ? new Int32Array(request.cancellation) : undefined;
        const shouldCancel = () => cancelled !== undefined && Atomics.load(cancelled, 0) !== 0;
        if (shouldCancel())
            throw new Error("Layout request cancelled");
        self.postMessage({ type: "progress", requestId: request.requestId, stage: request.type === "gedcom" ? "Parsing family file" : "Preparing layout" });
        const webSource = new URL("../../web/src/", import.meta.url);
        const [{ default: calculateTree }, { createLinks }, { serializeLayoutTree }, { normalizeChartData }, { parseGedcom }, importUtils] = await Promise.all([
            import(new URL("layout/calculate-tree.ts", webSource).href),
            import(new URL("layout/create-links.ts", webSource).href),
            import(new URL("layout/layout-protocol.ts", webSource).href),
            import(new URL("utils/chart-data.ts", webSource).href),
            import(new URL("utils/gedcom.ts", webSource).href),
            import(new URL("utils/import-layout.ts", webSource).href),
        ]);
        const data = normalizeChartData(request.type === "gedcom" ? parseGedcom(request.text) : request.data);
        if (request.type === "gedcom") {
            importedData = data;
            importStats = importUtils.getImportLayoutStats(data);
            importMainId = importUtils.getInitialMainId(data);
        }
        if (!data.length)
            throw new Error("The family file contains no people");
        if (data.length > (Number(process.env.GEDFLOW_LAYOUT_MAX_PEOPLE) || 10000))
            throw new Error("This family file contains more people than the layout service supports");
        const mainId = importMainId || importUtils.getInitialMainId(data);
        const limits = request.type === "gedcom" ? request.importLimits : undefined;
        if (limits && importStats && importUtils.exceedsImportLayoutLimits(importStats, limits)) {
            self.postMessage({ type: "import-choice-required", requestId: request.requestId, reason: "threshold", data, mainId, ...importStats });
            self.postMessage({ type: "complete", requestId: request.requestId });
            return;
        }
        const options = request.type === "gedcom" && !request.options.main_id ? { ...request.options, main_id: mainId } : request.options;
        const previous = request.type === 'layout' ? request.previous : undefined;
        // Routing around fixed cards cannot introduce a new generation. A new
        // parent/child edge that conflicts with the old rows needs the regular
        // layout solver, which also keeps the partners on their shared row.
        const previousNodes = new Map<string, any>(previous?.tree.nodes.map((node: any) => [node.personId, node]) || []);
        const previousPeople = new Map<string, any>(previous?.data.map(person => [person.id, person]) || []);
        const needsGenerationLayout = Boolean(previous && data.some((person: Record<string, any>) => {
            const child = previousNodes.get(person.id);
            const old = previousPeople.get(person.id);
            return child && old && person.rels.parents.some((parentId: string) => {
                const parent = previousNodes.get(parentId);
                return parent && !old.rels?.parents?.includes(parentId) &&
                    (child.depth <= parent.depth || child.y - parent.y < 70);
            });
        }));
        const personAddition = previous && options.show_all_people && options.main_id === previous.tree.main_id
            ? (await import(new URL('layout/incremental-person-layout.ts', webSource).href))
                .calculateIncrementalPersonLayout(normalizeChartData(previous.data), data, previous.tree)
            : null;
        const personRemoval = previous && options.show_all_people
            ? (await import(new URL('layout/incremental-person-removal.ts', webSource).href))
                .calculateIncrementalPersonRemoval(normalizeChartData(previous.data), data, previous.tree, options.main_id, true)
            : null;
        const incremental = personAddition || personRemoval || (previous && options.show_all_people && !needsGenerationLayout
            ? (await import(new URL('layout/incremental-relation-layout.ts', webSource).href))
                .calculateIncrementalRelationLayout(normalizeChartData(previous.data), data, previous.tree, undefined, true)
            : null);
        // Prefer fixed-card routing, but let the normal solver rearrange a
        // split/rejoined partner block when it has no safe incremental route.
        if (previous && options.show_all_people && !incremental && !needsGenerationLayout &&
            !hasOnlyRemovedRelationships(previous.data, data) &&
            !hasOnlyChangedPartners(previous.data, data) &&
            previous.tree.nodes.length === data.length &&
            data.every((person: Record<string, any>) => previous.tree.nodes.some((node: any) => node.personId === person.id)) &&
            data.some((person: Record<string, any>) => {
                const old = previous.data.find((candidate: Record<string, any>) => candidate.id === person.id);
                return old && (['parents', 'spouses', 'children'] as const)
                    .some(kind => JSON.stringify(old.rels?.[kind] || []) !== JSON.stringify(person.rels?.[kind] || []));
            }))
            throw new Error('No card-safe relationship route was found with the allowed family blocks. The existing card positions remain available.');
        let gpu: CrossingAccelerator | undefined;
        let native: ReturnType<typeof createRouteCounter> | undefined;
        let strategy = incremental ? `incremental-${incremental.tier}` : 'legacy';
        let treeDto: any;
        if (incremental) {
            self.postMessage({ type: 'progress', requestId: request.requestId, stage: 'Routing changed relationships' });
            treeDto = incremental.tree;
        } else {
          gpu = data.length >= 300 ? await (accelerator ??= createCrossingAccelerator()) : undefined;
          gpu?.beginJob();
          native = routeCounter ??= createRouteCounter();
          native.beginJob();
          self.postMessage({ type: "progress", requestId: request.requestId, stage: "Positioning people and routing relationships" });
          const tree = calculateTree(data, {
            should_cancel: shouldCancel,
            crossing_scorer: gpu?.score,
            route_counter: native.score,
            ancestor_first: process.env.GEDFLOW_LAYOUT_STRATEGY !== 'legacy',
            max_crossings: options.max_crossings,
            main_id: options.main_id,
            show_all_people: options.show_all_people,
            layout_mode: options.layout_mode,
            ancestry_depth: options.ancestry_depth,
            progeny_depth: options.progeny_depth,
            node_separation: options.node_separation,
            level_separation: options.level_separation,
            fallback_to_fast: options.fallback_to_fast,
        });
          const layoutTree = tree as any;
          const links = layoutTree.graph_links || [...new Map(layoutTree.data.flatMap((node: any) => createLinks(node, layoutTree.is_horizontal)).map((link: any) => [link.id, link])).values()];
          layoutTree.graph_links = links;
          treeDto = serializeLayoutTree(layoutTree, links, data);
          strategy = layoutTree.observable_layout?.strategy ?? 'legacy';
        }
        self.postMessage({ type: "progress", requestId: request.requestId, stage: "Preparing the finished graph" });
        self.postMessage({
            type: "result-start", requestId: request.requestId,
            counts: { data: data.length, nodes: treeDto.nodes.length, links: treeDto.links.length },
            tree: {
                dim: treeDto.dim, main_id: treeDto.main_id, is_horizontal: treeDto.is_horizontal,
                show_all_people: treeDto.show_all_people, debug_crossings: treeDto.debug_crossings,
                debug_family_junctions: treeDto.debug_family_junctions,
            },
        });
        sendChunks(request.requestId, "data", data);
        sendChunks(request.requestId, "nodes", treeDto.nodes);
        sendChunks(request.requestId, "links", treeDto.links);
        const configuredMode = process.env.GEDFLOW_LAYOUT_GPU ?? "auto";
        self.postMessage({ type: "complete", requestId: request.requestId, compute: {...(gpu?.getMetrics() ?? {
            mode: configuredMode === "on" || configuredMode === "auto" ? configuredMode : "off",gpuCalls:0,cpuCalls:0,
        }), native: native?.getMetrics() ?? { enabled: false, nativeCalls: 0, jsCalls: 0 }, strategy} });
    }
    catch (error) {
        if (request.type === "gedcom" && importedData?.length && importStats && request.options.layout_mode === "detailed"
            && error instanceof Error && error.message.includes("Observable detailed layout could not solve")) {
            self.postMessage({
                type: "import-choice-required", requestId: request.requestId, reason: "detailed-failed", data: importedData,
                mainId: importMainId || importedData[0]?.id || "",
                ...importStats,
            });
            self.postMessage({ type: "complete", requestId: request.requestId });
            return;
        }
        self.postMessage({ type: "error", requestId: request.requestId, message: error instanceof Error ? error.message : "Layout calculation failed" });
    }
};
function sendChunks(requestId: string, kind: "data" | "nodes" | "links", items: unknown[]) {
    const chunkSize = 64;
    for (let offset = 0; offset < items.length; offset += chunkSize) {
        self.postMessage({ type: "result-chunk", requestId, kind, offset, items: items.slice(offset, offset + chunkSize) });
    }
}

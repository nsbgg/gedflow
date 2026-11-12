import { createCrossingAccelerator, type CrossingAccelerator } from "./gpu/crossing-accelerator";
import { createRouteCounter } from "./native/route-counter";

let accelerator: Promise<CrossingAccelerator> | undefined;
let routeCounter: ReturnType<typeof createRouteCounter> | undefined;
type Data = Array<Record<string, any>>;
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
} | {
    type: "layout";
    requestId: string;
    cancellation?: SharedArrayBuffer;
    data: Data;
    options: LayoutOptions;
};
self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
    const request = event.data;
    try {
        const cancelled = request.cancellation ? new Int32Array(request.cancellation) : undefined;
        const shouldCancel = () => cancelled !== undefined && Atomics.load(cancelled, 0) !== 0;
        if (shouldCancel())
            throw new Error("Layout request cancelled");
        self.postMessage({ type: "progress", requestId: request.requestId, stage: request.type === "gedcom" ? "Parsing family file" : "Preparing layout" });
        const webSource = new URL("../../web/src/", import.meta.url);
        const [{ default: calculateTree }, { createLinks }, { serializeLayoutTree }, { normalizeChartData }, { parseGedcom }] = await Promise.all([
            import(new URL("layout/calculate-tree.ts", webSource).href),
            import(new URL("layout/create-links.ts", webSource).href),
            import(new URL("layout/layout-protocol.ts", webSource).href),
            import(new URL("utils/chart-data.ts", webSource).href),
            import(new URL("utils/gedcom.ts", webSource).href),
        ]);
        const data = normalizeChartData(request.type === "gedcom" ? parseGedcom(request.text) : request.data);
        if (!data.length)
            throw new Error("The family file contains no people");
        if (data.length > (Number(process.env.GEDFLOW_LAYOUT_MAX_PEOPLE) || 10000))
            throw new Error("This family file contains more people than the layout service supports");
        const options = request.options;
        const gpu = data.length >= 300 ? await (accelerator ??= createCrossingAccelerator()) : undefined;
        gpu?.beginJob();
        const native = routeCounter ??= createRouteCounter();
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
        self.postMessage({ type: "progress", requestId: request.requestId, stage: "Preparing the finished graph" });
        const treeDto = serializeLayoutTree(layoutTree, links, data);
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
        }), native: native.getMetrics(), strategy: layoutTree.observable_layout?.strategy??'legacy',
          ancestorCorePeople:layoutTree.observable_layout?.ancestorCorePeople} });
    }
    catch (error) {
        self.postMessage({ type: "error", requestId: request.requestId, message: error instanceof Error ? error.message : "Layout calculation failed" });
    }
};
function sendChunks(requestId: string, kind: "data" | "nodes" | "links", items: unknown[]) {
    const chunkSize = 64;
    for (let offset = 0; offset < items.length; offset += chunkSize) {
        self.postMessage({ type: "result-chunk", requestId, kind, offset, items: items.slice(offset, offset + chunkSize) });
    }
}

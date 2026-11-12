import { parseGedcom } from "../utils/gedcom";

self.onmessage = (event: MessageEvent<{ type?: string; contents?: string }>) => {
  if (event.data.type !== "parse" || typeof event.data.contents !== "string") return;
  try {
    self.postMessage({ type: "success", data: parseGedcom(event.data.contents) });
  } catch (error: unknown) {
    self.postMessage({ type: "error", message: error instanceof Error ? error.message : "GEDCOM parsing failed" });
  }
};

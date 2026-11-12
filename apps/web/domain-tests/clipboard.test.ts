import { afterEach, describe, expect, test } from "bun:test";
import { copyTextToClipboard } from "../src/utils/clipboard";

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
  else Reflect.deleteProperty(globalThis, "navigator");
  if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
  else Reflect.deleteProperty(globalThis, "document");
});

describe("copyTextToClipboard", () => {
  test("uses the Clipboard API when it succeeds", async () => {
    let copied = "";
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (value: string) => { copied = value; } } } });

    await copyTextToClipboard("https://example.test/mcp");

    expect(copied).toBe("https://example.test/mcp");
  });

  test("falls back to a selected textarea when clipboard permission is denied", async () => {
    let appended = false;
    let removed = false;
    let copied = false;
    const textarea = { value: "", style: {} as Record<string, string>, setAttribute() {}, select() {}, setSelectionRange() {}, remove() { removed = true; } };
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async () => { throw new Error("permission denied"); } } } });
    Object.defineProperty(globalThis, "document", { configurable: true, value: {
      body: { appendChild(element: typeof textarea) { appended = element === textarea; } },
      createElement() { return textarea; },
      execCommand(command: string) { copied = command === "copy" && textarea.value === "secret"; return copied; },
    } });

    await copyTextToClipboard("secret");

    expect(appended).toBe(true);
    expect(copied).toBe(true);
    expect(removed).toBe(true);
  });
});

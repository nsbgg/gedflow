import { describe, expect, test } from "bun:test";
import { LayoutJobPool, type LayoutWorker, type LayoutMessage } from "../src/layout-job-pool";

class FakeWorker implements LayoutWorker {
  sent: any[] = [];
  onmessage: LayoutWorker["onmessage"] = null;
  onerror: LayoutWorker["onerror"] = null;
  postMessage(message: unknown) { this.sent.push(message); }
  terminate() {}
  reply(type: string, extra = {}) { this.onmessage?.({ data: { type, requestId: this.sent.at(-1).requestId, ...extra } }); }
}
const input = (root = "a") => ({ type: "layout" as const, options: { main_id: root }, data: [{ id: root }] });
const setup = (size = 1) => {
  const workers: FakeWorker[] = [];
  const pool = new LayoutJobPool(() => { const worker = new FakeWorker(); workers.push(worker); return worker; }, size);
  return { pool, workers };
};

describe("backend layout job pooling", () => {
  test("shares a running calculation, replays chunks and preserves each request ID", () => {
    const { pool, workers } = setup();
    const first: LayoutMessage[] = [], second: LayoutMessage[] = [];
    pool.subscribe(input(), "first", message => first.push(message));
    workers[0]!.reply("progress", { stage: "positioning" });
    workers[0]!.reply("result-start", { counts: { nodes: 1 } });
    pool.subscribe(input(), "second", message => second.push(message));
    workers[0]!.reply("result-chunk", { kind: "nodes", offset: 0, items: [{ x: 1, y: 2 }] });
    workers[0]!.reply("complete");
    expect(workers).toHaveLength(1);
    expect(workers[0]!.sent).toHaveLength(1);
    expect(first.map(({ requestId, ...rest }) => rest)).toEqual(second.map(({ requestId, ...rest }) => rest));
    expect(first.every(message => message.requestId === "first")).toBe(true);
    expect(second.every(message => message.requestId === "second")).toBe(true);
    // Force refresh after completion starts a fresh calculation on the warm worker.
    pool.subscribe(input(), "fresh", () => {});
    expect(workers).toHaveLength(1);
    expect(workers[0]!.sent).toHaveLength(2);
    pool.close();
  });

  test("keeps shared work alive until its last consumer cancels", () => {
    const { pool, workers } = setup();
    const cancelFirst = pool.subscribe(input(), "first", () => {});
    const cancelSecond = pool.subscribe(input(), "second", () => {});
    const flag = new Int32Array(workers[0]!.sent[0].cancellation);
    cancelFirst(); expect(Atomics.load(flag, 0)).toBe(0);
    cancelSecond(); expect(Atomics.load(flag, 0)).toBe(1);
    pool.subscribe(input("b"), "next", () => {});
    expect(workers[0]!.sent).toHaveLength(1);
    workers[0]!.reply("error", { message: "cancelled" });
    expect(workers[0]!.sent).toHaveLength(2);
    pool.close();
  });

  test("removes cancelled queued jobs and bounds parallel workers", () => {
    const { pool, workers } = setup(2);
    pool.subscribe(input("a"), "a", () => {});
    pool.subscribe(input("b"), "b", () => {});
    const cancel = pool.subscribe(input("c"), "c", () => {});
    cancel();
    expect(workers).toHaveLength(2);
    workers[0]!.reply("complete");
    expect(workers[0]!.sent).toHaveLength(1);
    pool.close();
  });

  test("does not combine layouts whose array order or settings differ", () => {
    const { pool, workers } = setup(2);
    pool.subscribe({ type: "layout", options: {}, data: [{ id: "a" }, { id: "b" }] }, "a", () => {});
    pool.subscribe({ type: "layout", options: {}, data: [{ id: "b" }, { id: "a" }] }, "b", () => {});
    expect(workers).toHaveLength(2);
    pool.close();
  });

  test("rejects excess unique jobs while allowing another subscriber to shared work", () => {
    const worker = new FakeWorker();
    const pool = new LayoutJobPool(() => worker, 1, 1);
    pool.subscribe(input(), "first", () => {});
    expect(() => pool.subscribe(input(), "shared", () => {})).not.toThrow();
    expect(() => pool.subscribe(input("other"), "excess", () => {})).toThrow("queue is full");
    pool.close();
  });

  test("reports a crashed worker and replaces it to continue queued work", () => {
    const { pool, workers } = setup();
    const messages: LayoutMessage[] = [];
    pool.subscribe(input(), "failed", message => messages.push(message));
    pool.subscribe(input("next"), "next", () => {});
    workers[0]!.onerror?.({ message: "private internal error" });
    expect(messages).toEqual([{type:"error",requestId:"failed",message:"Layout worker failed"}]);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.sent).toHaveLength(1);
    pool.close();
  });
});

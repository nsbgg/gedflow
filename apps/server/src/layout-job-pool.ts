import { createHash } from "node:crypto";
export type LayoutInput = {
    type: "layout" | "gedcom";
    options: Record<string, unknown>;
    importLimits?: { people: number; partners: number; connections: number };
    data?: unknown[];
    previous?: { data: unknown[]; tree: Record<string, unknown> };
    text?: string;
};
export type LayoutMessage = {
    type: string;
    requestId: string;
    [key: string]: unknown;
};
export type LayoutWorker = {
    postMessage: (message: unknown) => void;
    terminate: () => unknown;
    onmessage: ((event: {
        data: LayoutMessage;
    }) => void) | null;
    onerror: ((event: {
        message?: string;
    }) => void) | null;
};
type Subscriber = {
    requestId: string;
    send: (message: LayoutMessage) => void;
};
type Job = {
    key: string;
    id: string;
    input: LayoutInput;
    cancellation: Int32Array;
    subscribers: Set<Subscriber>;
    history: LayoutMessage[];
    slot?: Slot;
};
type Slot = {
    worker: LayoutWorker;
    job?: Job;
};
const stable = (value: any): string => Array.isArray(value) ? `[${value.map(stable).join(',')}]`
    : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}` : JSON.stringify(value);
/** Running work is shared; account collaboration may also reuse bounded results. */
export class LayoutJobPool {
    private completed = new Map<string, { messages: LayoutMessage[]; expires: number; bytes: number }>();
    private reusable = new Set<string>();
    private slots: Slot[] = [];
    private jobs = new Map<string, Job>();
    private queue: Job[] = [];
    constructor(private createWorker: () => LayoutWorker, private size = 2, private maxJobs = 24) { }
    subscribe(input: LayoutInput, requestId: string, send: Subscriber["send"], reuse = false) {
        // Preserve array/input ordering: it can affect deterministic tie-breaking.
        // Previous geometry affects incremental results and is untrusted client input.
        // Share work/results only when ALL computation inputs match.
        const key = createHash("sha256").update(stable(input)).digest("hex");
        for (const [id, result] of this.completed) if (result.expires < Date.now()) this.completed.delete(id);
        const cached = reuse ? this.completed.get(key) : undefined;
        if (!reuse) this.completed.delete(key);
        if (cached) { for (const message of cached.messages) this.deliver({ requestId, send }, message); return () => {}; }
        let job = this.jobs.get(key);
        if (!job) {
            if (this.jobs.size >= this.maxJobs)
                throw new Error("The layout queue is full. Please retry shortly");
            job = { key, id: crypto.randomUUID(), input, cancellation: new Int32Array(new SharedArrayBuffer(4)), subscribers: new Set(), history: [] };
            this.jobs.set(key, job);
            this.queue.push(job);
        }
        if (reuse) this.reusable.add(key);
        const subscriber = { requestId, send };
        job.subscribers.add(subscriber);
        for (const message of job.history)
            this.deliver(subscriber, message);
        const currentJob = job;
        this.pump();
        let removed = false;
        return () => {
            if (removed)
                return;
            removed = true;
            currentJob.subscribers.delete(subscriber);
            if (currentJob.subscribers.size || this.jobs.get(key) !== currentJob)
                return;
            this.jobs.delete(key);
            this.reusable.delete(key);
            if (currentJob.slot) {
                // Do not free the worker until it acknowledges cancellation. This
                // keeps CPU-bound cancelled jobs from exceeding the pool limit.
                Atomics.store(currentJob.cancellation, 0, 1);
            }
            else
                this.queue = this.queue.filter(queued => queued !== currentJob);
        };
    }
    private deliver(subscriber: Subscriber, message: LayoutMessage) {
        try {
            subscriber.send({ ...message, requestId: subscriber.requestId });
        }
        catch { /* disconnected consumer */ }
    }
    private makeSlot() {
        const slot: Slot = { worker: this.createWorker() };
        slot.worker.onmessage = event => {
            const job = slot.job;
            if (!job || event.data.requestId !== job.id)
                return;
            job.history.push(event.data);
            for (const subscriber of job.subscribers)
                this.deliver(subscriber, event.data);
            if (event.data.type === "complete" || event.data.type === "error")
                this.finish(slot);
        };
        slot.worker.onerror = () => {
            const job = slot.job;
            if (job)
                for (const subscriber of job.subscribers)
                    this.deliver(subscriber, { type: "error", requestId: job.id, message: "Layout worker failed" });
            if (job && this.jobs.get(job.key) === job)
                this.jobs.delete(job.key);
            if (job) this.reusable.delete(job.key);
            this.slots = this.slots.filter(candidate => candidate !== slot);
            slot.worker.terminate();
            this.pump();
        };
        this.slots.push(slot);
        return slot;
    }
    private finish(slot: Slot) {
        const job = slot.job;
        if (job && this.reusable.delete(job.key) && job.history.at(-1)?.type === 'complete') {
            const bytes = JSON.stringify(job.history).length * 2;
            if (bytes < 32 * 1024 * 1024) {
                this.completed.set(job.key, { messages: [...job.history], expires: Date.now() + 5 * 60_000, bytes });
                while (this.completed.size > 10 || [...this.completed.values()].reduce((sum, item) => sum + item.bytes, 0) > 32 * 1024 * 1024) this.completed.delete(this.completed.keys().next().value!);
            }
        }
        if (job && this.jobs.get(job.key) === job)
            this.jobs.delete(job.key);
        if (job) {
            job.history.length = 0;
            job.subscribers.clear();
        }
        slot.job = undefined;
        this.pump();
    }
    private pump() {
        while (this.queue.length) {
            const slot = this.slots.find(slot => !slot.job) || (this.slots.length < this.size ? this.makeSlot() : undefined);
            if (!slot)
                return;
            const job = this.queue.shift()!;
            if (!job.subscribers.size)
                continue;
            slot.job = job;
            job.slot = slot;
            slot.worker.postMessage({ ...job.input, requestId: job.id, cancellation: job.cancellation.buffer });
        }
    }
    close() {
        for (const slot of this.slots) {
            if (slot.job)
                Atomics.store(slot.job.cancellation, 0, 1);
            slot.worker.terminate();
        }
        this.slots = [];
        this.queue = [];
        this.jobs.clear();
        this.completed.clear();
        this.reusable.clear();
    }
}

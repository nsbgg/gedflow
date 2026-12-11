import type { Client, TransactionMode } from '@libsql/client';

/** One connection boundary for ORM transactions and ordinary adapter queries. */
export function serializeClient(client: Client): Client {
  let tail = Promise.resolve();
  function acquire(): Promise<() => void> {
    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>(resolve => { release = resolve; });
    return previous.then(() => release);
  }
  async function run<T>(operation: () => T | Promise<T>): Promise<T> {
    const release = await acquire();
    try { return await operation(); } finally { release(); }
  }
  async function transaction(mode?: TransactionMode) {
    const release = await acquire();
    try {
      const active = mode === undefined ? await client.transaction() : await client.transaction(mode);
      return new Proxy(active, {
        get(target, property) {
          const value = Reflect.get(target, property, target);
          if (property === 'commit' || property === 'rollback') return async () => {
            try { return await value.call(target); }
            finally { if (target.closed) release(); }
          };
          if (property === 'close') return () => {
            try { return target.close(); } finally { release(); }
          };
          // Statements and savepoints already own the turn; queuing them again
          // would wait on the transaction's own commit and deadlock.
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    } catch (error) { release(); throw error; }
  }
  const operations = new Set(['execute', 'batch', 'executeMultiple', 'migrate', 'sync', 'reconnect']);
  return new Proxy(client, {
    get(target, property) {
      if (property === 'transaction') return transaction;
      const value = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (operations.has(String(property))) return (...args: unknown[]) => run(() => Reflect.apply(value, target, args));
      return value.bind(target);
    },
  });
}

import { Worker } from 'node:worker_threads';

/** Thrown when a DKLs round fails: the peer's message was invalid for the session. */
export class ProtocolError extends Error {
  constructor() {
    super('DKLs protocol step failed');
    this.name = 'ProtocolError';
  }
}

type WorkerReply = { id: number; ok: true; result: unknown } | { id: number; ok: false };

const WORKER_URL = new URL('./dkls-worker.mjs', import.meta.url);

/**
 * Runs DKLs signing rounds in a worker thread. A round that fails discards its worker, because
 * the library leaves a session that threw in an unusable state. The next round starts a new one.
 * Rounds run one at a time, in the order they were requested.
 */
export class DklsRunner {
  #worker: Worker | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #nextId = 0;
  #closed = false;

  /**
   * Runs one round in the worker, after any earlier round has finished.
   *
   * @param op - The operation name: `start`, `presign` or `finalize`.
   * @param args - Plain data for the operation.
   * @returns The operation's result.
   * @throws {ProtocolError} When the round fails or the worker dies during it.
   */
  run<T>(op: string, args: object): Promise<T> {
    const step = this.#queue.then(() => this.#dispatch<T>(op, args));
    this.#queue = step.catch(() => undefined);
    return step;
  }

  /** Stops the worker. Rounds requested afterwards are rejected. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#queue;
    const worker = this.#worker;
    this.#worker = null;
    await worker?.terminate();
  }

  #dispatch<T>(op: string, args: object): Promise<T> {
    if (this.#closed) {
      return Promise.reject(new Error('DklsRunner is closed'));
    }
    const worker = this.#ensureWorker();
    const id = this.#nextId;
    this.#nextId += 1;
    return new Promise<T>((resolve, reject) => {
      const detach = (): void => {
        worker.off('message', onMessage);
        worker.off('error', onLost);
        worker.off('exit', onLost);
      };
      const onMessage = (reply: WorkerReply): void => {
        detach();
        if (reply.id !== id || !reply.ok) {
          this.#discard(worker);
          reject(new ProtocolError());
          return;
        }
        resolve(reply.result as T);
      };
      const onLost = (): void => {
        detach();
        this.#discard(worker);
        reject(new ProtocolError());
      };
      worker.on('message', onMessage);
      worker.on('error', onLost);
      worker.on('exit', onLost);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- worker_threads has no targetOrigin
      worker.postMessage({ id, op, args });
    });
  }

  #ensureWorker(): Worker {
    if (this.#worker !== null) {
      return this.#worker;
    }
    const worker = new Worker(WORKER_URL);
    // Without a listener, an error from an idle worker would crash the process.
    worker.on('error', () => this.#discard(worker));
    worker.on('exit', () => this.#discard(worker));
    this.#worker = worker;
    return worker;
  }

  #discard(worker: Worker): void {
    if (this.#worker === worker) {
      this.#worker = null;
    }
    void worker.terminate();
  }
}

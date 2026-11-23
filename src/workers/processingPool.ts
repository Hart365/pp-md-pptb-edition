import ProcessingWorker from './processing.worker?worker&inline';
import type { ProcessingInputs, ProcessingOutputs, ProcessingResponse } from './processingProtocol';

/** Bound CPU and model-copy costs even on machines advertising many logical cores. */
export const PROCESSING_CONCURRENCY = 2;

/** Host/transport failures can be retried locally; processing errors must still surface. */
export class ProcessingWorkerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProcessingWorkerUnavailableError';
  }
}

export class ProcessingPool {
  private readonly idle: Worker[] = [];
  private readonly active = new Map<Worker, (reason: Error) => void>();
  private readonly pending: Array<{ start: () => void; reject: (reason: Error) => void }> = [];
  private closed = false;

  constructor(private readonly signal: AbortSignal) {
    signal.addEventListener('abort', this.dispose, { once: true });
    if (signal.aborted) this.dispose();
  }

  run<K extends keyof ProcessingInputs>(
    kind: K,
    input: ProcessingInputs[K],
    onProgress?: (percent: number) => void,
    onStatus?: (message: string) => void,
  ): Promise<ProcessingOutputs[K]> {
    return new Promise((resolve, reject) => {
      const start = () => {
        let worker: Worker;
        try {
          worker = this.idle.pop() ?? new ProcessingWorker();
        } catch (error) {
          reject(new ProcessingWorkerUnavailableError(error instanceof Error ? error.message : 'The host could not create a processing worker.'));
          this.pending.shift()?.start();
          return;
        }
        const finish = (error?: Error, value?: ProcessingOutputs[K]) => {
          worker.onmessage = null;
          worker.onerror = null;
          worker.onmessageerror = null;
          this.active.delete(worker);
          if (error) {
            worker.terminate();
            reject(error);
          } else {
            this.idle.push(worker);
            resolve(value!);
          }
          this.pending.shift()?.start();
        };
        this.active.set(worker, (reason) => finish(reason));
        worker.onmessage = (event: MessageEvent<ProcessingResponse>) => {
          const response = event.data;
          if (response.kind === 'progress') onProgress?.(response.percent);
          else if (response.kind === 'status') onStatus?.(response.message);
          else if (response.kind === 'error') {
            const error = new Error(response.message);
            error.name = response.name;
            finish(error);
          } else {
            // Each worker handles exactly one request at a time; the result belongs to K.
            finish(undefined, response.value as ProcessingOutputs[K]);
          }
        };
        worker.onerror = (event) => {
          event.preventDefault();
          finish(new ProcessingWorkerUnavailableError(event.message || 'The host could not run the solution processing worker.'));
        };
        worker.onmessageerror = () => finish(new ProcessingWorkerUnavailableError('The solution processing worker returned unreadable data.'));
        try {
          const transfer = kind === 'parse' ? [(input as ProcessingInputs['parse']).data] : [];
          worker.postMessage({ kind, input }, transfer);
        } catch (error) {
          finish(new ProcessingWorkerUnavailableError(error instanceof Error ? error.message : 'Unable to send data to the solution processing worker.'));
        }
      };
      if (this.closed) reject(new DOMException('Solution processing was cancelled.', 'AbortError'));
      else if (this.active.size < PROCESSING_CONCURRENCY) start();
      else this.pending.push({ start, reject });
    });
  }

  readonly dispose = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.signal.removeEventListener('abort', this.dispose);
    const reason = new DOMException('Solution processing was cancelled.', 'AbortError');
    this.pending.splice(0).forEach((job) => job.reject(reason));
    [...this.active.values()].forEach((reject) => reject(reason));
    this.idle.splice(0).forEach((worker) => worker.terminate());
  };
}

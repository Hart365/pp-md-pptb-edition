import { ProcessingPool, ProcessingWorkerUnavailableError } from './processingPool';
import { executeProcessingRequest } from './processingTasks';
import type { ProcessingInputs, ProcessingOutputs, ProcessingRequest } from './processingProtocol';

export const PROCESSING_FALLBACK_MESSAGE =
  'Background workers are unavailable in this host. Continuing documentation processing in compatibility mode; Dataverse collection remains concurrent.';

/** Retries host failures without rereading Dataverse or losing transferred ZIP bytes. */
export class ProcessingRunner {
  private readonly pool: ProcessingPool;
  private compatibilityMode = false;
  private disposed = false;
  private localQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly signal: AbortSignal,
    private readonly onFallback?: (message: string) => void,
  ) {
    this.pool = new ProcessingPool(signal);
  }

  async run<K extends keyof ProcessingInputs>(
    kind: K,
    input: ProcessingInputs[K],
    onProgress?: (percent: number) => void,
    onStatus?: (message: string) => void,
  ): Promise<ProcessingOutputs[K]> {
    this.checkCancelled();
    if (!this.compatibilityMode) {
      try {
        // The worker detaches the sent buffer; retain the original for a local retry.
        const workerInput = kind === 'parse'
          ? { data: (input as ProcessingInputs['parse']).data.slice(0) } as ProcessingInputs[K]
          : input;
        return await this.pool.run(kind, workerInput, onProgress, onStatus);
      } catch (error) {
        this.checkCancelled();
        if (error instanceof ProcessingWorkerUnavailableError) {
          if (!this.compatibilityMode) {
            this.compatibilityMode = true;
            this.pool.dispose();
            console.warn(PROCESSING_FALLBACK_MESSAGE, error);
            this.onFallback?.(PROCESSING_FALLBACK_MESSAGE);
          }
        } else if (!(this.compatibilityMode && error instanceof Error && error.name === 'AbortError')) {
          throw error;
        }
      }
    }

    const result = this.localQueue.then(async () => {
      // Yield between CPU-heavy stages so progress and cancellation can be handled.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      this.checkCancelled();
      const request = { kind, input } as ProcessingRequest;
      const value = await executeProcessingRequest(request, (percent) => {
        this.checkCancelled();
        onProgress?.(percent);
      }, (message) => {
        this.checkCancelled();
        onStatus?.(message);
      });
      this.checkCancelled();
      return value as ProcessingOutputs[K];
    });
    // Keep the scheduling tail usable after a failed job; its caller receives the rejection.
    this.localQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  dispose(): void {
    this.disposed = true;
    this.pool.dispose();
  }

  private checkCancelled(): void {
    if (this.signal.aborted || this.disposed) throw new DOMException('Solution processing was cancelled.', 'AbortError');
  }
}

import type { ParsedSolution, SolutionCollectionPolicy } from '../types/solution';
import {
  buildParsedSolutionFromDataverse,
  type DataverseProgressUpdate,
  type DataverseSolutionSummary,
} from './solutionService';
import {
  throwIfDataverseCollectionCancelled,
  waitForDataverseOperations,
  withDataverseAbortSignal,
} from './dataverseClient';

export const SOLUTION_COLLECTION_CONCURRENCY = 2;

interface CollectionCallbacks {
  onProgress: (index: number, update: DataverseProgressUpdate) => void;
  onSettled: (index: number, result: PromiseSettledResult<ParsedSolution>) => void;
}

/** Collect concurrently but return outcomes in selection order, retaining every failure. */
export async function collectDataverseSolutions(
  summaries: DataverseSolutionSummary[],
  policy: SolutionCollectionPolicy,
  signal: AbortSignal,
  callbacks: CollectionCallbacks,
): Promise<PromiseSettledResult<ParsedSolution>[]> {
  return withDataverseAbortSignal(signal, async () => {
    const results: PromiseSettledResult<ParsedSolution>[] = new Array(summaries.length);
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(SOLUTION_COLLECTION_CONCURRENCY, summaries.length) }, async () => {
      while (nextIndex < summaries.length) {
        const index = nextIndex++;
        let result: PromiseSettledResult<ParsedSolution>;
        try {
          throwIfDataverseCollectionCancelled();
          const value = await buildParsedSolutionFromDataverse(
            summaries[index].solutionId,
            (update) => callbacks.onProgress(index, update),
            policy,
          );
          throwIfDataverseCollectionCancelled();
          result = { status: 'fulfilled', value };
        } catch (reason) {
          result = { status: 'rejected', reason };
        }
        results[index] = result;
        callbacks.onSettled(index, result);
      }
    });
    await waitForDataverseOperations(workers);
    return results;
  });
}

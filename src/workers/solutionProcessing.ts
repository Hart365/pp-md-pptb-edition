import type { ParsedSolution } from '../types/solution';
import type { DocumentContext } from '../generator/markdownGenerator';
import type { GenerationPreferences, SolutionResult } from '../generator/documentGeneration';
import { PROCESSING_CONCURRENCY } from './processingPool';
import { ProcessingRunner } from './processingRunner';
import { restoreInstallationAnalysis } from '../generator/installationAnalysis';

interface ParseCallbacks {
  onProgress: (index: number, percent: number) => void;
  onSettled: (index: number, result: PromiseSettledResult<ParsedSolution>) => void;
  onFallback?: (message: string) => void;
}

export async function parseSolutionsInWorkers(
  files: File[],
  signal: AbortSignal,
  callbacks: ParseCallbacks,
): Promise<PromiseSettledResult<ParsedSolution>[]> {
  const pool = new ProcessingRunner(signal, callbacks.onFallback);
  const outcomes: PromiseSettledResult<ParsedSolution>[] = new Array(files.length);
  let nextIndex = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(PROCESSING_CONCURRENCY, files.length) }, async () => {
      while (nextIndex < files.length) {
        const index = nextIndex++;
        let outcome: PromiseSettledResult<ParsedSolution>;
        try {
          if (signal.aborted) throw new DOMException('Solution processing was cancelled.', 'AbortError');
          const data = await files[index].arrayBuffer();
          const value = await pool.run('parse', { data }, (percent) => callbacks.onProgress(index, percent));
          outcome = { status: 'fulfilled', value };
        } catch (reason) {
          outcome = { status: 'rejected', reason };
        }
        outcomes[index] = outcome;
        callbacks.onSettled(index, outcome);
      }
    }));
    return outcomes;
  } finally {
    pool.dispose();
  }
}

export async function generateDocumentsInWorkers(
  results: SolutionResult[],
  preferences: GenerationPreferences,
  context: DocumentContext,
  signal: AbortSignal,
  onFallback?: (message: string) => void,
  onStatus?: (message: string) => void,
): Promise<SolutionResult[]> {
  const pool = new ProcessingRunner(signal, onFallback);
  try {
    onStatus?.('Comparing selected solutions and enriching shared component metadata...');
    const prepared = await pool.run('prepare', { results: results.filter((entry) => !entry.isConsolidated && !entry.isReport) });
    let nextIndex = 0;
    let completed = 0;
    const total = prepared.enrichedBase.length;
    await Promise.all(Array.from({ length: Math.min(PROCESSING_CONCURRENCY, prepared.enrichedBase.length) }, async () => {
      while (nextIndex < prepared.enrichedBase.length) {
        const index = nextIndex++;
        const entry = prepared.enrichedBase[index];
        onStatus?.(`Generating ${entry.solution.metadata.displayName || entry.solution.metadata.uniqueName} (${completed} of ${total} solution documents complete)...`);
        const document = await pool.run('document', { entry, dependencyContext: prepared.dependencyContext, preferences, context });
        prepared.enrichedBase[index] = { ...entry, ...document };
        completed += 1;
        onStatus?.(`Generated ${completed} of ${total} solution documents...`);
      }
    }));
    onStatus?.('Building combined documentation and installation reports...');
    const transported = await pool.run('finish', { prepared, preferences, context }, undefined, onStatus);
    return transported.map((entry) => ({
      ...entry,
      installationAnalysis: entry.installationAnalysis ? restoreInstallationAnalysis(entry.installationAnalysis) : undefined,
    }));
  } finally {
    pool.dispose();
  }
}

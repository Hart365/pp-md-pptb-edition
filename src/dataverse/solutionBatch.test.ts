import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedSolution } from '../types/solution';
import { buildParsedSolutionFromDataverse, type DataverseSolutionSummary } from './solutionService';
import { collectDataverseSolutions, SOLUTION_COLLECTION_CONCURRENCY } from './solutionBatch';

vi.mock('./solutionService', () => ({ buildParsedSolutionFromDataverse: vi.fn() }));
const collect = vi.mocked(buildParsedSolutionFromDataverse);
const model: ParsedSolution = {
  metadata: { uniqueName: 'sample', displayName: 'Sample', version: '1.0', publisherName: 'Test', isManaged: false },
  entities: [], optionSets: [], forms: [], views: [], processes: [], apps: [], webResources: [],
  securityRoles: [], fieldSecurityProfiles: [], connectionReferences: [], environmentVariables: [],
  emailTemplates: [], reports: [], dashboards: [], pluginAssemblies: [], warnings: [],
  agents: [], aiModels: [], desktopFlows: [], dataflows: [], customApis: [], offlineProfiles: [],
};
const summaries: DataverseSolutionSummary[] = ['a', 'b', 'c', 'd'].map((name) => ({
  solutionId: name, uniqueName: name, displayName: name, version: '1.0', isManaged: false,
}));

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('concurrent Dataverse solution collection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('overlaps solutions within the cap and preserves selection order despite out-of-order completion', async () => {
    const gates = summaries.map(() => gate());
    const models = summaries.map((summary) => ({ ...model, metadata: { ...model.metadata, uniqueName: summary.uniqueName } }));
    let active = 0;
    let peak = 0;
    collect.mockImplementation(async (id, onProgress) => {
      const index = summaries.findIndex((summary) => summary.solutionId === id);
      active += 1;
      peak = Math.max(peak, active);
      onProgress?.({ message: 'Reading', percent: 45 });
      await gates[index].promise;
      active -= 1;
      return models[index];
    });
    const callbacks = { onProgress: vi.fn(), onSettled: vi.fn() };
    const run = collectDataverseSolutions(summaries, 'environmentAppendix', new AbortController().signal, callbacks);
    expect(collect).toHaveBeenCalledTimes(SOLUTION_COLLECTION_CONCURRENCY);
    gates[1].resolve();
    await vi.waitFor(() => expect(collect).toHaveBeenCalledTimes(3));
    gates[0].resolve();
    await vi.waitFor(() => expect(collect).toHaveBeenCalledTimes(4));
    gates[3].resolve();
    await vi.waitFor(() => expect(callbacks.onSettled).toHaveBeenCalledTimes(3));
    gates[2].resolve();
    const outcomes = await run;
    expect(outcomes).toEqual(models.map((value) => ({ status: 'fulfilled', value })));
    expect(peak).toBe(SOLUTION_COLLECTION_CONCURRENCY);
    expect(callbacks.onSettled.mock.calls.map(([index]) => index)).toEqual([1, 0, 3, 2]);
    expect(callbacks.onProgress.mock.calls.map(([index]) => index)).toEqual([0, 1, 2, 3]);
    expect(collect.mock.calls.every(([, , policy]) => policy === 'environmentAppendix')).toBe(true);
  });

  it('retains individual failures and continues collecting the remaining solutions', async () => {
    const failure = new Error('Access denied');
    collect.mockImplementation(async (id) => {
      if (id === 'b') throw failure;
      return model;
    });
    const callbacks = { onProgress: vi.fn(), onSettled: vi.fn() };
    const outcomes = await collectDataverseSolutions(summaries, 'solutionOnly', new AbortController().signal, callbacks);
    expect(outcomes[1]).toEqual({ status: 'rejected', reason: failure });
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(3);
    expect(callbacks.onSettled).toHaveBeenCalledTimes(4);
    expect(collect).toHaveBeenCalledTimes(4);
  });

  it('retains completed solutions, cancels in-flight results and does not start pending solutions', async () => {
    const controller = new AbortController();
    const gates = summaries.map(() => gate());
    collect.mockImplementation(async (id) => {
      const index = summaries.findIndex((summary) => summary.solutionId === id);
      await gates[index].promise;
      return model;
    });
    const callbacks = { onProgress: vi.fn(), onSettled: vi.fn() };
    const run = collectDataverseSolutions(summaries, 'solutionOnly', controller.signal, callbacks);
    gates[0].resolve();
    await vi.waitFor(() => expect(collect).toHaveBeenCalledTimes(3));
    controller.abort();
    gates[1].resolve();
    gates[2].resolve();
    const outcomes = await run;
    expect(outcomes[0]).toEqual({ status: 'fulfilled', value: model });
    expect(outcomes.slice(1).every((outcome) => outcome.status === 'rejected' && outcome.reason.name === 'AbortError')).toBe(true);
    expect(collect).toHaveBeenCalledTimes(3);
    expect(callbacks.onSettled).toHaveBeenCalledTimes(4);
  });

  it('handles empty selections and rejects pre-cancelled runs without starting collection', async () => {
    const callbacks = { onProgress: vi.fn(), onSettled: vi.fn() };
    await expect(collectDataverseSolutions([], 'solutionOnly', new AbortController().signal, callbacks)).resolves.toEqual([]);
    const controller = new AbortController();
    controller.abort();
    await expect(collectDataverseSolutions(summaries, 'solutionOnly', controller.signal, callbacks)).rejects.toMatchObject({ name: 'AbortError' });
    expect(collect).not.toHaveBeenCalled();
  });
});

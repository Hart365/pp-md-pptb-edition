import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import * as XLSX from 'xlsx-js-style';
import type { ProcessingRequest, ProcessingResponse, ProcessingOutputs } from './processingProtocol';
import { ProcessingPool, PROCESSING_CONCURRENCY } from './processingPool';
import { generateDocumentsInWorkers, parseSolutionsInWorkers } from './solutionProcessing';
import {
  prepareDocuments, rebuildResults, type SolutionResult, type GenerationPreferences,
} from '../generator/documentGeneration';
import { executeProcessingRequest } from './processingTasks';
import { ProcessingRunner, PROCESSING_FALLBACK_MESSAGE } from './processingRunner';
import { DEFAULT_DOCUMENTATION_SCOPE, DEFAULT_DOCUMENTATION_SETTINGS } from '../generator/markdownGenerator';
import { renderInstallationMarkdown } from '../generator/localDocumentation';
import { createInstallationGuideWorkbook } from '../api/excelExporter';
import type { ParsedSolution } from '../types/solution';

const { FakeWorker } = vi.hoisted(() => {
  class FakeWorker {
    static instances: FakeWorker[] = [];
    static automatic = false;
    static creationError = false;
    static postingError = false;
    onmessage: ((event: { data: ProcessingResponse }) => void) | null = null;
    onerror: ((event: { message: string; preventDefault: () => void }) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    terminated = false;
    requests: ProcessingRequest[] = [];
    constructor() {
      if (FakeWorker.creationError) throw new Error('Workers blocked by host');
      FakeWorker.instances.push(this);
    }
    postMessage(request: ProcessingRequest, transfer: Transferable[]) {
      if (FakeWorker.postingError) throw new Error('Worker message failed');
      const cloned = structuredClone(request, { transfer });
      this.requests.push(cloned);
      if (FakeWorker.automatic) {
        void import('./processingTasks').then(async ({ executeProcessingRequest }) => {
          try {
            const value = await executeProcessingRequest(
              cloned, (percent) => this.emit({ kind: 'progress', percent }), (message) => this.emit({ kind: 'status', message }),
            );
            this.emit({ kind: 'result', value });
          } catch (error) {
            this.emit({ kind: 'error', name: error instanceof Error ? error.name : 'Error', message: error instanceof Error ? error.message : 'Failed' });
          }
        });
      }
    }
    emit(response: ProcessingResponse) {
      if (!this.terminated) this.onmessage?.({ data: structuredClone(response) });
    }
    complete(value: ProcessingOutputs[keyof ProcessingOutputs]) { this.emit({ kind: 'result', value }); }
    terminate() { this.terminated = true; }
  }
  return { FakeWorker };
});

vi.mock('./processing.worker?worker&inline', () => ({ default: FakeWorker }));

const preferences: GenerationPreferences = {
  erdMode: 'compact', includeDiagrams: false, includeDefaultColumns: true,
  scope: DEFAULT_DOCUMENTATION_SCOPE,
  documentationSettings: { ...DEFAULT_DOCUMENTATION_SETTINGS, generateInstallationGuide: true },
};
const context = { client: 'Synthetic client', contract: '', sow: '', project: '', sprint: '', releaseDate: '' };
function solution(name: string): ParsedSolution {
  return {
    metadata: { uniqueName: name, displayName: name, version: '1.0', publisherName: 'Test', isManaged: false },
    entities: [], optionSets: [], forms: [], views: [], processes: [], apps: [], webResources: [],
    securityRoles: [], fieldSecurityProfiles: [], connectionReferences: [], environmentVariables: [],
    emailTemplates: [], reports: [], dashboards: [], pluginAssemblies: [], warnings: [],
    agents: [], aiModels: [], desktopFlows: [], dataflows: [], customApis: [], offlineProfiles: [],
    missingDependencies: [],
  };
}
const result = (model: ParsedSolution): SolutionResult => ({ solution: model, markdown: '', fileName: `${model.metadata.uniqueName}.zip` });
async function zipFile(name: string): Promise<File> {
  const zip = new JSZip();
  zip.file('solution.xml', `<ImportExportXml><SolutionManifest><UniqueName>${name}</UniqueName><Version>1.0</Version></SolutionManifest></ImportExportXml>`);
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], `${name}.zip`);
}

describe('processing worker pool', () => {
  const pools: ProcessingPool[] = [];
  function pool(controller = new AbortController()) {
    const value = new ProcessingPool(controller.signal);
    pools.push(value);
    return value;
  }
  beforeEach(() => {
    FakeWorker.instances = [];
    FakeWorker.automatic = false;
    FakeWorker.creationError = false;
    FakeWorker.postingError = false;
  });
  afterEach(() => pools.splice(0).forEach((value) => value.dispose()));

  it('uses at most two workers, reuses them and keeps each request result and progress separate', async () => {
    const workers = pool();
    const progress = vi.fn();
    const status = vi.fn();
    const a = workers.run('parse', { data: new ArrayBuffer(1) }, progress, status);
    const b = workers.run('parse', { data: new ArrayBuffer(2) });
    const c = workers.run('parse', { data: new ArrayBuffer(3) });
    expect(FakeWorker.instances).toHaveLength(PROCESSING_CONCURRENCY);
    const [first, second] = FakeWorker.instances;
    first.emit({ kind: 'progress', percent: 45 });
    expect(progress).toHaveBeenCalledWith(45);
    first.emit({ kind: 'status', message: 'Calculating installation order...' });
    expect(status).toHaveBeenCalledExactlyOnceWith('Calculating installation order...');
    second.complete(solution('b'));
    expect(second.requests).toHaveLength(2);
    second.complete(solution('c'));
    first.complete(solution('a'));
    expect((await Promise.all([a, b, c])).map((model) => model.metadata.uniqueName)).toEqual(['a', 'b', 'c']);
    expect(FakeWorker.instances).toHaveLength(2);
    workers.dispose();
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true);
  });

  it('terminates active workers and cancels all queued requests without starting them', async () => {
    const controller = new AbortController();
    const workers = pool(controller);
    const requests = Array.from({ length: 5 }, () => workers.run('parse', { data: new ArrayBuffer(1) }));
    const settled = Promise.allSettled(requests);
    controller.abort();
    expect((await settled).every((outcome) => outcome.status === 'rejected' && outcome.reason.name === 'AbortError')).toBe(true);
    expect(FakeWorker.instances).toHaveLength(2);
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true);
    await expect(workers.run('parse', { data: new ArrayBuffer(1) })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('surfaces worker crashes and unreadable messages and continues queued work', async () => {
    const workers = pool();
    const first = workers.run('parse', { data: new ArrayBuffer(1) });
    const second = workers.run('parse', { data: new ArrayBuffer(1) });
    const third = workers.run('parse', { data: new ArrayBuffer(1) });
    const outcomes = Promise.allSettled([first, second, third]);
    FakeWorker.instances[0].onerror?.({ message: 'Worker crashed', preventDefault: vi.fn() });
    FakeWorker.instances[1].onmessageerror?.();
    FakeWorker.instances[2].complete(solution('third'));
    const values = await outcomes;
    expect(values[0]).toMatchObject({ status: 'rejected', reason: { name: 'ProcessingWorkerUnavailableError', message: 'Worker crashed' } });
    expect(values[1]).toMatchObject({ status: 'rejected', reason: { name: 'ProcessingWorkerUnavailableError', message: 'The solution processing worker returned unreadable data.' } });
    expect(values[2].status).toBe('fulfilled');
  });

  it('reports worker construction and postMessage failures explicitly', async () => {
    const workers = pool();
    FakeWorker.creationError = true;
    await expect(workers.run('parse', { data: new ArrayBuffer(1) })).rejects.toThrow('Workers blocked by host');
    FakeWorker.creationError = false;
    FakeWorker.postingError = true;
    await expect(workers.run('parse', { data: new ArrayBuffer(1) })).rejects.toThrow('Worker message failed');
    expect(FakeWorker.instances[0].terminated).toBe(true);
  });

  it('transfers ZIP buffers instead of copying them', async () => {
    const workers = pool();
    const data = new ArrayBuffer(10);
    const request = workers.run('parse', { data });
    expect(data.byteLength).toBe(0);
    const posted = FakeWorker.instances[0].requests[0];
    expect(posted.kind === 'parse' && posted.input.data.byteLength).toBe(10);
    FakeWorker.instances[0].complete(solution('sample'));
    await request;
  });
});

describe('parallel parsing and document orchestration', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    FakeWorker.instances = [];
    FakeWorker.automatic = true;
    FakeWorker.creationError = false;
    FakeWorker.postingError = false;
  });
  afterEach(() => vi.useRealTimers());

  it('parses valid ZIPs around an invalid archive and returns outcomes in input order', async () => {
    const files = [await zipFile('a'), new File(['invalid archive'], 'bad.zip'), await zipFile('c')];
    const callbacks = { onProgress: vi.fn(), onSettled: vi.fn() };
    const outcomes = await parseSolutionsInWorkers(files, new AbortController().signal, callbacks);
    expect(outcomes[0]).toMatchObject({ status: 'fulfilled', value: { metadata: { uniqueName: 'a' } } });
    expect(outcomes[1].status).toBe('rejected');
    expect(outcomes[2]).toMatchObject({ status: 'fulfilled', value: { metadata: { uniqueName: 'c' } } });
    expect(callbacks.onSettled).toHaveBeenCalledTimes(3);
    expect(callbacks.onProgress).toHaveBeenCalledWith(0, 100);
    expect(callbacks.onProgress).toHaveBeenCalledWith(2, 100);
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true);
  });

  it('does not read files or launch workers when parsing is already cancelled', async () => {
    const files = [await zipFile('a')];
    const read = vi.spyOn(files[0], 'arrayBuffer');
    const controller = new AbortController();
    controller.abort();
    const outcomes = await parseSolutionsInWorkers(files, controller.signal, { onProgress: vi.fn(), onSettled: vi.fn() });
    expect(outcomes[0]).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
    expect(read).not.toHaveBeenCalled();
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('bounds simultaneous file reads and skips unread files after cancellation', async () => {
    const files = await Promise.all(['a', 'b', 'c'].map(zipFile));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reads = files.map((file) => vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
      await gate;
      return new ArrayBuffer(1);
    }));
    const controller = new AbortController();
    const run = parseSolutionsInWorkers(files, controller.signal, { onProgress: vi.fn(), onSettled: vi.fn() });
    expect(reads[0]).toHaveBeenCalledTimes(1);
    expect(reads[1]).toHaveBeenCalledTimes(1);
    expect(reads[2]).not.toHaveBeenCalled();
    controller.abort();
    release();
    expect((await run).every((outcome) => outcome.status === 'rejected' && outcome.reason.name === 'AbortError')).toBe(true);
    expect(reads[2]).not.toHaveBeenCalled();
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('overlaps individual generation and waits for every document before building shared reports', async () => {
    FakeWorker.automatic = false;
    const sources = [result(solution('a')), result(solution('b'))];
    const run = generateDocumentsInWorkers(sources, preferences, context, new AbortController().signal);
    FakeWorker.instances[0].complete(prepareDocuments(sources));
    await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(2));
    const documents = FakeWorker.instances.map((worker) => ({ worker, request: worker.requests[worker.requests.length - 1] }));
    expect(documents.map(({ request }) => request.kind)).toEqual(['document', 'document']);
    documents[1].worker.complete(await executeProcessingRequest(documents[1].request, vi.fn()));
    await Promise.resolve();
    expect(FakeWorker.instances.flatMap((worker) => worker.requests).some((request) => request.kind === 'finish')).toBe(false);
    documents[0].worker.complete(await executeProcessingRequest(documents[0].request, vi.fn()));
    await vi.waitFor(() => expect(FakeWorker.instances.flatMap((worker) => worker.requests).some((request) => request.kind === 'finish')).toBe(true));
    const finishing = FakeWorker.instances.find((worker) => worker.requests[worker.requests.length - 1]?.kind === 'finish')!;
    finishing.complete(await executeProcessingRequest(finishing.requests[finishing.requests.length - 1], vi.fn()));
    expect((await run).map((entry) => entry.fileName)).toEqual([
      'a.zip', 'b.zip', 'all-selected-solutions.md', 'Solution Installation Guide.md',
    ]);
    expect(FakeWorker.instances).toHaveLength(2);
  });

  it('matches sequential output, retains imported documents and supports cloned installation analysis in Excel', async () => {
    const provider = solution('a_provider');
    provider.entities = [{ name: 'new_table', logicalName: 'new_table', displayName: 'Table', isCustom: true, attributes: [], relationships: [] }];
    const consumer = solution('b_consumer');
    consumer.metadata.dependencies = [{ solutionName: 'a_provider' }];
    const imported = { ...result(solution('imported')), isImportedMarkdown: true, markdown: '# Imported text' };
    const sources = [result(consumer), result(provider), imported];
    const expected = rebuildResults(sources, preferences, context);
    const actual = await generateDocumentsInWorkers(sources, preferences, context, new AbortController().signal);
    expect(actual.map((entry) => entry.fileName)).toEqual(expected.map((entry) => entry.fileName));
    expect(actual.map((entry) => entry.markdown)).toEqual(expected.map((entry) => entry.markdown));
    expect(actual.find((entry) => entry.isImportedMarkdown)?.markdown).toBe('# Imported text');
    const plan = actual.find((entry) => entry.reportKind === 'installation')!.installationAnalysis!;
    expect(renderInstallationMarkdown(plan, { includeDiagrams: false })).toBe(actual.find((entry) => entry.reportKind === 'installation')!.markdown);
    expect(plan.stepOf(plan.selected[0])).toBe(1);
    expect(plan.stepLabel(plan.selected[1])).toBe('Step 2');
    expect(plan.analysis.solutionsNamed('a_provider')[0]).toBe(plan.selected[0]);
    expect(plan.analysis.classify(plan.selected[1], {
      dependentName: 'Form', dependentType: 'Form', requiredName: 'new_table', requiredType: 'Table', tableLogicalNames: [],
    }).status).toBe('selected');
    const workbook = await createInstallationGuideWorkbook(renderInstallationMarkdown(plan), plan);
    expect(XLSX.read(await workbook.arrayBuffer()).SheetNames).toContain('Installation Nodes');
    const rebuilt = await generateDocumentsInWorkers(actual, preferences, context, new AbortController().signal);
    expect(rebuilt.map((entry) => entry.markdown)).toEqual(actual.map((entry) => entry.markdown));
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true);
  });

  it('reports real generation stages after collection, including calculation and finalisation', async () => {
    const status = vi.fn();
    await generateDocumentsInWorkers(
      [result(solution('a')), result(solution('b'))], preferences, context, new AbortController().signal, undefined, status,
    );
    const messages = status.mock.calls.map(([message]) => String(message));
    expect(messages[0]).toContain('Comparing selected solutions');
    expect(messages).toContain('Generated 2 of 2 solution documents...');
    const combined = messages.indexOf('Building the combined All Selected Solutions document...');
    const analysis = messages.indexOf('Calculating installation order, dependencies, cycles and blockers...');
    const rendering = messages.indexOf('Creating the Solution Installation Guide and its supporting tables...');
    expect(combined).toBeGreaterThan(messages.indexOf('Generated 2 of 2 solution documents...'));
    expect(analysis).toBeGreaterThan(combined);
    expect(rendering).toBeGreaterThan(analysis);
    expect(messages[messages.length - 1]).toBe('Finalising documents and preparing the documentation viewer...');
  });

  it('cancels document generation without publishing partial results', async () => {
    FakeWorker.automatic = false;
    const controller = new AbortController();
    const run = generateDocumentsInWorkers([result(solution('a'))], preferences, context, controller.signal);
    const rejected = expect(run).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await rejected;
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true);
  });
});

describe('host-compatible processing fallback', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    FakeWorker.instances = [];
    FakeWorker.automatic = false;
    FakeWorker.creationError = false;
    FakeWorker.postingError = false;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('finishes collected Dataverse models when the host blocks worker construction', async () => {
    FakeWorker.creationError = true;
    const sources = [result(solution('a')), result(solution('b'))];
    const fallback = vi.fn();
    const status = vi.fn();
    const actual = await generateDocumentsInWorkers(sources, preferences, context, new AbortController().signal, fallback, status);
    expect(actual.map((entry) => entry.markdown)).toEqual(rebuildResults(sources, preferences, context).map((entry) => entry.markdown));
    expect(actual.find((entry) => entry.reportKind === 'installation')?.installationAnalysis?.installable).toHaveLength(2);
    expect(fallback).toHaveBeenCalledExactlyOnceWith(PROCESSING_FALLBACK_MESSAGE);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(FakeWorker.instances).toHaveLength(0);
    expect(status).toHaveBeenCalledWith('Calculating installation order, dependencies, cycles and blockers...');
    expect(status).toHaveBeenLastCalledWith('Finalising documents and preparing the documentation viewer...');
  });

  it('recovers from asynchronous worker startup failure with the reported empty host error', async () => {
    const fallback = vi.fn();
    const run = generateDocumentsInWorkers([result(solution('a'))], preferences, context, new AbortController().signal, fallback);
    FakeWorker.instances[0].onerror?.({ message: '', preventDefault: vi.fn() });
    const actual = await run;
    expect(actual[0].markdown).toContain('a');
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(FakeWorker.instances[0].terminated).toBe(true);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('retries both concurrent generation jobs locally when one worker fails', async () => {
    const sources = [result(solution('a')), result(solution('b'))];
    const fallback = vi.fn();
    const run = generateDocumentsInWorkers(sources, preferences, context, new AbortController().signal, fallback);
    FakeWorker.instances[0].complete(prepareDocuments(sources));
    await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(2));
    FakeWorker.instances[0].onerror?.({ message: 'Host blocked worker', preventDefault: vi.fn() });
    const actual = await run;
    expect(actual.map((entry) => entry.markdown)).toEqual(rebuildResults(sources, preferences, context).map((entry) => entry.markdown));
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true);
  });

  it('preserves transferred ZIP bytes for a local retry and reports invalid files separately', async () => {
    const files = [await zipFile('a'), await zipFile('b'), new File(['invalid zip'], 'bad.zip')];
    const reads = files.map((file) => vi.spyOn(file, 'arrayBuffer'));
    const callbacks = { onProgress: vi.fn(), onSettled: vi.fn(), onFallback: vi.fn() };
    const run = parseSolutionsInWorkers(files, new AbortController().signal, callbacks);
    await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(2));
    FakeWorker.instances[0].onerror?.({ message: '', preventDefault: vi.fn() });
    const outcomes = await run;
    expect(outcomes[0]).toMatchObject({ status: 'fulfilled', value: { metadata: { uniqueName: 'a' } } });
    expect(outcomes[1]).toMatchObject({ status: 'fulfilled', value: { metadata: { uniqueName: 'b' } } });
    expect(outcomes[2].status).toBe('rejected');
    expect(reads.every((read) => read.mock.calls.length === 1)).toBe(true);
    expect(callbacks.onFallback).toHaveBeenCalledTimes(1);
    expect(callbacks.onSettled).toHaveBeenCalledTimes(3);
    expect(callbacks.onProgress).toHaveBeenCalledWith(0, 100);
    expect(callbacks.onProgress).toHaveBeenCalledWith(1, 100);
  });

  it('continues locally when sending a worker message fails', async () => {
    FakeWorker.postingError = true;
    const actual = await generateDocumentsInWorkers([result(solution('a'))], preferences, context, new AbortController().signal);
    expect(actual[0].markdown).toContain('a');
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(FakeWorker.instances[0].terminated).toBe(true);
  });

  it('honours cancellation before a queued compatibility task executes', async () => {
    FakeWorker.creationError = true;
    const controller = new AbortController();
    const run = generateDocumentsInWorkers([result(solution('a'))], preferences, context, controller.signal, () => controller.abort());
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('does not retry application processing errors in compatibility mode', async () => {
    const fallback = vi.fn();
    const runner = new ProcessingRunner(new AbortController().signal, fallback);
    const task = runner.run('parse', { data: new ArrayBuffer(1) });
    FakeWorker.instances[0].emit({ kind: 'error', name: 'Error', message: 'Invalid solution manifest' });
    await expect(task).rejects.toThrow('Invalid solution manifest');
    expect(fallback).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    runner.dispose();
  });
});

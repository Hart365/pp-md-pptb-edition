import type { EnvironmentAppendix, ParsedSolution } from '../types/solution';
import {
  generateMarkdown, generateDiagnosticsMarkdown, consolidateSolutions,
  fillSolutionGapsFromPeerSolutions, didPeerGapFillAddData, splitDiagramsDocument,
  type DocumentContext, type DocumentationScope, type DocumentationSettings, type EnrichmentIndicators,
} from './markdownGenerator';
import { analyzeInstallation, type InstallationAnalysis } from './installationAnalysis';
import { renderInstallationMarkdown } from './localDocumentation';

export interface SolutionResult {
  solution:  ParsedSolution;
  sourceSolution?: ParsedSolution;
  dependencyContext?: ParsedSolution[];
  installationAnalysis?: InstallationAnalysis;
  markdown:  string;
  fileName:  string;
  isConsolidated?: boolean;
  isReport?: boolean;
  isImportedMarkdown?: boolean;
  reportKind?: 'installation' | 'dependencies' | 'diagnostics';
  peerGapFillApplied?: boolean;
  dataverseMetadataEnriched?: boolean;
  diagramsMarkdown?: string;
  diagnosticsMarkdown?: string;
  /**
   * Environment-wide appendix collected for this run. Kept on the result (not the parsed solution)
   * so it renders only in the consolidated "All Selected Solutions" document.
   */
  environmentAppendix?: EnvironmentAppendix;
}

export type ErdMode = 'compact' | 'detailed-relationships';

export interface GenerationPreferences {
  erdMode: ErdMode;
  includeDiagrams: boolean;
  includeDefaultColumns: boolean;
  scope: DocumentationScope;
  documentationSettings: DocumentationSettings;
}

export function solutionDisplayName(solution: ParsedSolution): string {
  return (solution.metadata.displayName || solution.metadata.uniqueName || '').trim();
}

export function sortSolutionResults(results: SolutionResult[]): SolutionResult[] {
  return [...results].sort((left, right) => solutionDisplayName(left.solution).localeCompare(
    solutionDisplayName(right.solution),
    undefined,
    { numeric: true, sensitivity: 'base' },
  ));
}

export function resultEnrichmentIndicators(result: Pick<SolutionResult, 'peerGapFillApplied' | 'dataverseMetadataEnriched'>): EnrichmentIndicators {
  return {
    peerGapFillApplied: result.peerGapFillApplied,
    dataverseMetadataEnriched: result.dataverseMetadataEnriched,
  };
}

export function buildConsolidatedResult(
  results: SolutionResult[],
  generationPreferences: GenerationPreferences,
  documentContext: DocumentContext,
  dependencyContext: ParsedSolution[],
): SolutionResult {
  const solutions = results.map((r) => r.solution);
  const aggregated: ParsedSolution = {
    ...consolidateSolutions(solutions),
    environmentAppendix: results.find((result) => result.environmentAppendix)?.environmentAppendix,
  };
  const indicators: EnrichmentIndicators = {
    peerGapFillApplied: results.some((result) => result.peerGapFillApplied),
    dataverseMetadataEnriched: results.some((result) => result.dataverseMetadataEnriched),
  };
  const fullMarkdownWithDiagrams = generateMarkdown(aggregated, {
    erdMode: generationPreferences.erdMode,
    documentContext,
    enrichmentIndicators: indicators,
    includeDiagrams: generationPreferences.includeDiagrams,
    includeDefaultColumns: generationPreferences.includeDefaultColumns,
    scope: generationPreferences.scope,
    documentationSettings: generationPreferences.documentationSettings,
    dependencyContext,
  });
  const splitDocument = generationPreferences.includeDiagrams
    ? splitDiagramsDocument(fullMarkdownWithDiagrams, 'All Selected Solutions: Diagrams')
    : undefined;
  const diagramsMarkdown = splitDocument?.diagramsMarkdown || undefined;
  const markdown = splitDocument?.mainMarkdown ?? fullMarkdownWithDiagrams;

  return {
    solution: aggregated,
    dependencyContext,
    markdown,
    fileName: 'all-selected-solutions.md',
    isConsolidated: true,
    diagramsMarkdown,
    diagnosticsMarkdown: generateDiagnosticsMarkdown(aggregated) || undefined,
    environmentAppendix: aggregated.environmentAppendix,
    peerGapFillApplied: indicators.peerGapFillApplied,
    dataverseMetadataEnriched: indicators.dataverseMetadataEnriched,
  };
}

export function generateSolutionDocument(
  solution: ParsedSolution,
  generationPreferences: GenerationPreferences,
  documentContext: DocumentContext,
  dependencyContext: ParsedSolution[],
  enrichmentIndicators?: EnrichmentIndicators,
): Pick<SolutionResult, 'markdown' | 'diagramsMarkdown' | 'diagnosticsMarkdown'> {
  const fullMarkdownWithDiagrams = generateMarkdown(solution, {
    erdMode: generationPreferences.erdMode,
    documentContext,
    enrichmentIndicators,
    includeDiagrams: generationPreferences.includeDiagrams,
    includeDefaultColumns: generationPreferences.includeDefaultColumns,
    scope: generationPreferences.scope,
    documentationSettings: generationPreferences.documentationSettings,
    dependencyContext,
  });
  const shouldSeparate = generationPreferences.includeDiagrams
    && (generationPreferences.documentationSettings.separateDiagramsDocument || isLargeOrComplexMarkdown(fullMarkdownWithDiagrams));
  const splitDocument = shouldSeparate
    ? splitDiagramsDocument(fullMarkdownWithDiagrams, `${solution.metadata.displayName || solution.metadata.uniqueName}: Diagrams`)
    : undefined;

  return {
    markdown: splitDocument?.mainMarkdown ?? fullMarkdownWithDiagrams,
    diagramsMarkdown: splitDocument?.diagramsMarkdown || undefined,
    diagnosticsMarkdown: generateDiagnosticsMarkdown(solution) || undefined,
  };
}

export interface PreparedDocuments {
  enrichedBase: SolutionResult[];
  dependencyContext: ParsedSolution[];
  importedMarkdown: SolutionResult[];
}

export function prepareDocuments(baseResults: SolutionResult[]): PreparedDocuments {
  const importedMarkdown = baseResults.filter((entry) => entry.isImportedMarkdown);
  const sourcesByIdentity = new Map<string, SolutionResult>();
  baseResults.filter((entry) => !entry.isConsolidated && !entry.isReport && !entry.isImportedMarkdown)
    .forEach((entry) => {
      const source = entry.sourceSolution ?? entry.solution;
      const identity = `${source.metadata.uniqueName.trim().toLowerCase()}|${source.metadata.version}|${source.metadata.isManaged}`;
      if (!sourcesByIdentity.has(identity)) sourcesByIdentity.set(identity, { ...entry, solution: source, sourceSolution: source });
    });
  const sourceResults = sortSolutionResults([...sourcesByIdentity.values()]);
  const dependencyContext = sourceResults.map((entry) => entry.sourceSolution ?? entry.solution);
  const sortedBase = sourceResults;
  const sharedMerged = sortedBase.length > 1
    ? consolidateSolutions(sortedBase.map((entry) => entry.solution))
    : undefined;

  const enrichedBase: SolutionResult[] = sortedBase.map((entry, index, allEntries) => {
    const peerSolutions = allEntries
      .filter((_, peerIndex) => peerIndex !== index)
      .map((peer) => peer.solution);
    const enrichedSolution = fillSolutionGapsFromPeerSolutions(entry.solution, peerSolutions, sharedMerged);
    const peerGapFillApplied = didPeerGapFillAddData(entry.solution, enrichedSolution);

    return {
      ...entry,
      sourceSolution: entry.sourceSolution ?? entry.solution,
      dependencyContext,
      solution: enrichedSolution,
      peerGapFillApplied,
    };
  });

  return { enrichedBase, dependencyContext, importedMarkdown };
}

export function finishDocuments(
  prepared: PreparedDocuments,
  generationPreferences: GenerationPreferences,
  documentContext: DocumentContext,
  onStatus?: (message: string) => void,
): SolutionResult[] {
  const { dependencyContext, importedMarkdown } = prepared;
  const enrichedBase = [...prepared.enrichedBase];
  // The Environment Appendix is only rendered in the consolidated document, so that document is
  // always created when an appendix exists, even for a single solution.
  const hasEnvironmentAppendix = enrichedBase.some((entry) => entry.environmentAppendix);
  if ((generationPreferences.documentationSettings.createConsolidatedDocument && enrichedBase.length > 1) || hasEnvironmentAppendix) {
    onStatus?.('Building the combined All Selected Solutions document...');
    enrichedBase.push(buildConsolidatedResult(enrichedBase, generationPreferences, documentContext, dependencyContext));
  }
  const reports: SolutionResult[] = [];
  if (generationPreferences.documentationSettings.generateInstallationGuide && dependencyContext.length > 0) {
    const source = dependencyContext[0];
    onStatus?.('Calculating installation order, dependencies, cycles and blockers...');
    const installationAnalysis = analyzeInstallation(dependencyContext);
    onStatus?.('Creating the Solution Installation Guide and its supporting tables...');
    const fullMarkdown = renderInstallationMarkdown(installationAnalysis, { includeDiagrams: generationPreferences.includeDiagrams });
    const shouldSeparate = generationPreferences.includeDiagrams
      && (generationPreferences.documentationSettings.separateDiagramsDocument || isLargeOrComplexMarkdown(fullMarkdown));
    const splitDocument = shouldSeparate ? splitDiagramsDocument(fullMarkdown, 'Solution Installation Guide: Diagrams') : undefined;
    reports.push({
      solution: {
        ...source,
        metadata: { ...source.metadata, displayName: 'Solution Installation Guide' },
      },
      sourceSolution: source,
      dependencyContext,
      installationAnalysis,
      markdown: splitDocument?.mainMarkdown ?? fullMarkdown,
      diagramsMarkdown: splitDocument?.diagramsMarkdown || undefined,
      fileName: 'Solution Installation Guide.md',
      isReport: true,
      reportKind: 'installation',
    });
  }
  onStatus?.('Finalising documents and preparing the documentation viewer...');
  return [...enrichedBase, ...reports, ...importedMarkdown].map((entry) => ({ ...entry, dependencyContext }));
}

export function rebuildResults(
  results: SolutionResult[],
  generationPreferences: GenerationPreferences,
  documentContext: DocumentContext,
): SolutionResult[] {
  const prepared = prepareDocuments(results);
  prepared.enrichedBase = prepared.enrichedBase.map((entry) => ({
    ...entry,
    ...generateSolutionDocument(entry.solution, generationPreferences, documentContext, prepared.dependencyContext, resultEnrichmentIndicators(entry)),
  }));
  return finishDocuments(prepared, generationPreferences, documentContext);
}

export function isLargeOrComplexMarkdown(markdown: string): boolean {
  const lengthThreshold = 45000;
  const headingThreshold = 80;
  const tableRowThreshold = 250;
  const mermaidThreshold = 6;

  const headingCount = (markdown.match(/^#{2,6}\s+/gm) ?? []).length;
  const tableRowCount = (markdown.match(/^\|.*\|\s*$/gm) ?? []).length;
  const mermaidCount = (markdown.match(/```mermaid/g) ?? []).length;

  return markdown.length >= lengthThreshold
    || headingCount >= headingThreshold
    || tableRowCount >= tableRowThreshold
    || mermaidCount >= mermaidThreshold;
}

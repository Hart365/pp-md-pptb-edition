import type { ParsedSolution } from '../types/solution';
import type { DocumentContext } from '../generator/markdownGenerator';
import type { GenerationPreferences, PreparedDocuments, SolutionResult } from '../generator/documentGeneration';
import type { InstallationAnalysisData } from '../generator/installationAnalysis';

export type TransportedResult = Omit<SolutionResult, 'installationAnalysis'> & {
  installationAnalysis?: InstallationAnalysisData;
};

export interface ProcessingInputs {
  parse: { data: ArrayBuffer };
  prepare: { results: SolutionResult[] };
  document: {
    entry: SolutionResult;
    dependencyContext: ParsedSolution[];
    preferences: GenerationPreferences;
    context: DocumentContext;
  };
  finish: { prepared: PreparedDocuments; preferences: GenerationPreferences; context: DocumentContext };
}

export interface ProcessingOutputs {
  parse: ParsedSolution;
  prepare: PreparedDocuments;
  document: Pick<SolutionResult, 'markdown' | 'diagramsMarkdown' | 'diagnosticsMarkdown'>;
  finish: TransportedResult[];
}

export type ProcessingRequest = {
  [K in keyof ProcessingInputs]: { kind: K; input: ProcessingInputs[K] };
}[keyof ProcessingInputs];

export type ProcessingResponse =
  | { kind: 'progress'; percent: number }
  | { kind: 'status'; message: string }
  | { kind: 'result'; value: ProcessingOutputs[keyof ProcessingOutputs] }
  | { kind: 'error'; name: string; message: string };

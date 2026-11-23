import { parseSolutionZip } from '../parser/solutionParser';
import {
  prepareDocuments, finishDocuments, generateSolutionDocument, resultEnrichmentIndicators,
} from '../generator/documentGeneration';
import { installationAnalysisData } from '../generator/installationAnalysis';
import type { ProcessingRequest, ProcessingOutputs } from './processingProtocol';

export async function executeProcessingRequest(
  request: ProcessingRequest,
  onProgress: (percent: number) => void,
  onStatus?: (message: string) => void,
): Promise<ProcessingOutputs[keyof ProcessingOutputs]> {
  switch (request.kind) {
    case 'parse':
      return parseSolutionZip(request.input.data, onProgress);
    case 'prepare':
      return prepareDocuments(request.input.results);
    case 'document': {
      const { entry, dependencyContext, preferences, context } = request.input;
      return generateSolutionDocument(entry.solution, preferences, context, dependencyContext, resultEnrichmentIndicators(entry));
    }
    case 'finish':
      return finishDocuments(request.input.prepared, request.input.preferences, request.input.context, onStatus)
        .map((entry) => ({
          ...entry,
          installationAnalysis: entry.installationAnalysis ? installationAnalysisData(entry.installationAnalysis) : undefined,
        }));
  }
}

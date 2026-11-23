import type { MissingDependency, ParsedSolution } from '../types/solution';
import { missingDependenciesNotice } from './missingDependencies';
import {
  analyzeDependencies, dependencyKey, describeDependencyLocations, describeDependent, describeEnvironmentSolution, describeRequired,
  environmentProviders, requiredComponentIdentity, solutionNameOf,
  DEPENDENCY_STATUS_LABELS, type DependencyResolution, type DependencyStatus,
} from './dependencyAnalysis';
import { buildInstallationGraph, type InstallationBlocker, type InstallationPrerequisiteEdge } from './installationGraph';

const PLATFORM_SOLUTIONS = /^(system|basic|active|default)$/i;
const MICROSOFT_SOLUTIONS = /^(ms[a-z0-9]*_|msdyn|mscrm|msft|microsoft)/i;

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function analyzeInstallation(solutions: ParsedSolution[]) {
  const analysis = analyzeDependencies(solutions);
  const selected = analysis.solutions;
  const name = (solution: ParsedSolution) => solution.metadata.uniqueName;
  const prerequisites = new Map(selected.map((solution) => [solution, new Map<ParsedSolution, Set<string>>()]));
  const prerequisiteEdges: InstallationPrerequisiteEdge[] = [];
  const blockers = new Map<ParsedSolution, string[]>();
  const blockerDetails: InstallationBlocker[] = [];
  const missingRows: string[][] = [];
  const environmentRows: string[][] = [];
  const targetPrerequisites: Array<{
    consumer: ParsedSolution;
    owner: string;
    required: string;
    detail: string;
    dependency?: MissingDependency;
  }> = [];
  const templateRows: string[][] = [];
  const inferredReferences: Array<{
    consumer: ParsedSolution;
    dependency: MissingDependency;
    status: DependencyStatus;
    providers: ParsedSolution[];
    resolution: string;
  }> = [];
  const notes = new Set<string>();
  const addIssue = (consumer: string, dependent: string, required: string, owner: string, action: string) =>
    missingRows.push([consumer, dependent, required, '–', '–', '–', '–', owner, 'Not applicable (solution-level issue)', action]);
  const block = (
    solution: ParsedSolution,
    reason: string,
    kind: InstallationBlocker['kind'] = 'direct',
    dependency?: MissingDependency,
    detail?: string,
  ) => {
    blockers.set(solution, unique([...(blockers.get(solution) ?? []), reason]));
    if (!blockerDetails.some((entry) => entry.solution === solution && entry.reason === reason
      && entry.kind === kind && entry.dependency === dependency)) {
      blockerDetails.push({ solution, reason, kind, dependency, detail });
    }
  };
  const require = (solution: ParsedSolution, provider: ParsedSolution, reason: string, dependency?: MissingDependency) => {
    if (provider === solution) return;
    const reasons = prerequisites.get(solution);
    if (reasons) reasons.set(provider, new Set([...(reasons.get(provider) ?? []), reason]));
    prerequisiteEdges.push({ consumer: solution, provider, reason, dependency });
  };
  const reaches = (source: ParsedSolution, target: ParsedSolution, visited = new Set<ParsedSolution>()): boolean => {
    if (source === target) return true;
    if (visited.has(source)) return false;
    visited.add(source);
    return [...(prerequisites.get(source)?.keys() ?? [])].some((provider) => reaches(provider, target, visited));
  };

  selected.forEach((solution) => {
    const versions = selected.filter((candidate) => dependencyKey(name(candidate)) === dependencyKey(name(solution)));
    if (versions.length > 1) {
      const reason = `Several variants of ${name(solution)} are selected (${versions.map((item) => item.metadata.version).join(', ')}). Select only one.`;
      block(solution, reason);
      addIssue(name(solution), 'Solution import', name(solution), 'Duplicate selection', reason);
    }
    const notice = missingDependenciesNotice(solution);
    if (notice) {
      block(solution, 'Dependency manifest unavailable or incomplete.');
      addIssue(name(solution), 'Solution import', 'Dependency manifest', '–',
        'Dependency information is unavailable or incomplete. Review Diagnostics and validate the solution ZIP or collection results.');
    }
    solution.warnings.filter((warning) => /^solution\.xml contains .*dependency entr.*without a solution name/.test(warning)).forEach((warning) => {
      block(solution, 'Dependency manifest contains unreadable entries.');
      addIssue(name(solution), 'Solution import', 'Dependency manifest', '–', warning);
    });
    (solution.metadata.dependencies ?? []).filter((dependency) => !dependency.isInternal && dependency.versionSource !== 'exported').forEach((dependency) => {
      const required = solutionNameOf(dependency.solutionName);
      const providers = analysis.solutionsNamed(required).filter((provider) => provider !== solution);
      const minimum = dependency.version ? ` (minimum ${dependency.version})` : '';
      if (providers.length === 1) {
        require(solution, providers[0], 'Declared solution dependency');
        const actual = providers[0].metadata.version;
        if (dependency.version && (!/^\d+(\.\d+){0,3}$/.test(actual) || !/^\d+(\.\d+){0,3}$/.test(dependency.version) || compareVersions(actual, dependency.version) < 0)) {
          const reason = `Requires ${required} ${dependency.version} or later; the selected solution is ${actual}.`;
          block(solution, reason);
          addIssue(name(solution), 'Solution import', `Solution: ${required}${minimum}`, required, `${reason} Select a compatible version.`);
        }
      } else if (PLATFORM_SOLUTIONS.test(required) || MICROSOFT_SOLUTIONS.test(required)) {
        const owner = `Solution: ${required}${minimum}`;
        const detail = 'Microsoft/platform solution. Verify it is installed in the target environment.';
        environmentRows.push([owner, 'Solution import', name(solution), detail]);
        targetPrerequisites.push({ consumer: solution, owner, required: 'Solution import', detail });
      } else {
        block(solution, `Requires solution ${required}, which is not selected.`);
        addIssue(name(solution), 'Solution import', `Solution: ${required}${minimum}`, required, 'Not among the selected solutions. Install it in the target environment first, or select/export its solution and regenerate.');
      }
    });
  });

  analysis.resolutions.forEach((resolution) => {
    if (resolution.status === 'selected') resolution.providers.forEach((provider) =>
      require(resolution.consumerSolution, provider, 'Import dependency', resolution.dependency));
    if (resolution.status === 'missing') {
      block(resolution.consumerSolution, 'Missing import dependencies.', 'direct', resolution.dependency, resolution.reason);
      const identity = requiredComponentIdentity(resolution.dependency);
      missingRows.push([
        resolution.consumer, describeDependent(resolution.dependency), describeRequired(resolution.dependency),
        identity.table || '–', identity.column || '–', identity.schemaName || 'Unknown / not supplied',
        identity.id || 'Not supplied', resolution.owner ?? '–', describeDependencyLocations(resolution.dependency), resolution.reason,
      ]);
    }
    if (resolution.status === 'environment') {
      const owner = resolution.owner ?? describeRequired(resolution.dependency);
      const required = describeRequired(resolution.dependency);
      environmentRows.push([owner, required, resolution.consumer, resolution.reason]);
      targetPrerequisites.push({
        consumer: resolution.consumerSolution, owner, required, detail: resolution.reason, dependency: resolution.dependency,
      });
    }
  });

  selected.forEach((solution) => solution.emailTemplates.forEach((template) => {
    const references = [
      ...(template.entityLogicalName && template.entityLogicalName !== 'global' && !/^\d+$/.test(template.entityLogicalName)
        ? [{ requiredType: 'Table', requiredName: template.entityLogicalName }] : []),
      ...(template.referencedFields ?? []).flatMap((field) => [
        { requiredType: 'Table', requiredName: field.entityLogicalName },
        { requiredType: 'Column', requiredName: field.attributeLogicalName, requiredParent: field.entityLogicalName },
      ]),
    ];
    references.forEach((reference) => {
      const dependency: MissingDependency = { ...reference, dependentName: template.name, dependentType: 'Email Template', tableLogicalNames: [] };
      const result = analysis.classify(solution, dependency);
      let resolution = result.reason;
      if (result.status === 'selected') {
        const conflicts = result.providers.filter((provider) => reaches(provider, solution));
        if (conflicts.length) {
          block(solution, 'Inferred email template reference conflicts with the declared order.', 'direct', dependency);
          resolution = `Inferred reference to ${conflicts.map(name).join(', ')} conflicts with the declared order; manual review required.`;
        } else {
          result.providers.forEach((provider) => require(solution, provider, 'Inferred email template reference', dependency));
          resolution = `Install after ${result.providers.map(name).join(', ')} (inferred from the template, not a declared import prerequisite).`;
        }
      } else if (result.status === 'missing') {
        resolution = 'Not found in the selected ZIPs or the standard platform. Verify it exists in the target environment (inferred reference; not treated as a missing import prerequisite).';
        notes.add(`Verify inferred ${reference.requiredType.toLowerCase()} ${[('requiredParent' in reference ? reference.requiredParent : ''), reference.requiredName].filter(Boolean).join('.')} used by ${name(solution)} email templates.`);
      }
      templateRows.push([name(solution), template.name, describeRequired(dependency), resolution]);
      inferredReferences.push({ consumer: solution, dependency, status: result.status, providers: result.providers, resolution });
    });
  }));

  const ordered: ParsedSolution[] = [];
  const remaining = new Set(selected);
  while (remaining.size) {
    const ready = [...remaining].filter((solution) => [...(prerequisites.get(solution)?.keys() ?? [])].every((provider) => !remaining.has(provider)));
    if (!ready.length) break;
    ready.sort((left, right) => name(left).localeCompare(name(right)));
    ready.forEach((solution) => { ordered.push(solution); remaining.delete(solution); });
  }
  const cycleMembers = new Set([...remaining].filter((solution) =>
    [...(prerequisites.get(solution)?.keys() ?? [])].some((provider) =>
      remaining.has(provider) && reaches(provider, solution))));
  cycleMembers.forEach((solution) => {
    const cycle = [...(prerequisites.get(solution)?.entries() ?? [])]
      .filter(([provider]) => cycleMembers.has(provider) && reaches(provider, solution))
      .map(([provider, reasons]) => `${name(provider)} (${[...reasons].join(', ')})`);
    block(solution, `Circular dependency: requires ${cycle.join('; ')}, which in turn requires this solution. No safe installation order exists.`, 'cycle');
  });
  const remainingBlocked = new Set([...remaining].filter((solution) => !cycleMembers.has(solution)));
  let blockedAnotherSolution = true;
  while (blockedAnotherSolution) {
    blockedAnotherSolution = false;
    [...remainingBlocked].forEach((solution) => {
      const failed = [...(prerequisites.get(solution)?.keys() ?? [])].filter((provider) => blockers.has(provider));
      if (failed.length) {
        block(solution, `Waits for blocked prerequisite ${failed.map(name).join(', ')}.`, 'waiting');
        remainingBlocked.delete(solution);
        blockedAnotherSolution = true;
      }
    });
  }
  remainingBlocked.forEach((solution) => block(solution, 'No safe installation order could be determined from the selected dependency graph.', 'undetermined'));
  ordered.forEach((solution) => {
    const failed = [...(prerequisites.get(solution)?.keys() ?? [])].filter((provider) => blockers.has(provider));
    if (failed.length) block(solution, `Waits for blocked prerequisite ${failed.map(name).join(', ')}.`, 'waiting');
  });
  const installable = ordered.filter((solution) => !blockers.has(solution));
  const graph = buildInstallationGraph(selected, prerequisites, prerequisiteEdges, installable);
  const circularRows = prerequisiteEdges.filter((edge) => cycleMembers.has(edge.consumer)
    && cycleMembers.has(edge.provider) && reaches(edge.provider, edge.consumer)).map((edge) => {
    const identity = edge.dependency ? requiredComponentIdentity(edge.dependency) : undefined;
    return [
      name(edge.consumer), name(edge.provider), edge.dependency ? describeDependent(edge.dependency) : 'Solution import',
      edge.dependency ? describeRequired(edge.dependency) : `Solution: ${name(edge.provider)}`,
      identity?.schemaName || '–', identity?.id || '–', edge.reason,
    ];
  });
  const count = (status: DependencyStatus) => analysis.resolutions.filter((resolution) => resolution.status === status).length;
  const group = (status: DependencyStatus) => {
    const groups = new Map<string, DependencyResolution[]>();
    analysis.resolutions.filter((resolution) => resolution.status === status).forEach((resolution) => {
      const key = `${resolution.consumer}|${resolution.providers.map(name).sort().join(', ')}`;
      groups.set(key, [...(groups.get(key) ?? []), resolution]);
    });
    return [...groups.values()];
  };
  const stepOf = (solution: ParsedSolution) => {
    const index = installable.indexOf(solution);
    return index < 0 ? undefined : index + 1;
  };
  const stepLabel = (solution: ParsedSolution) => {
    const step = stepOf(solution);
    return step ? `Step ${step}` : 'Blocked';
  };
  const selectedPairs = new Map<string, { consumer: ParsedSolution; provider: ParsedSolution; items: DependencyResolution[] }>();
  analysis.resolutions.filter((resolution) => resolution.status === 'selected').forEach((resolution) =>
    resolution.providers.filter((provider) => provider !== resolution.consumerSolution).forEach((provider) => {
      const key = `${name(resolution.consumerSolution)}|${name(provider)}`;
      const entry = selectedPairs.get(key) ?? { consumer: resolution.consumerSolution, provider, items: [] };
      entry.items.push(resolution);
      selectedPairs.set(key, entry);
    }));
  const pairStatus = (consumer: ParsedSolution, provider: ParsedSolution): { blocking: boolean; text: string } => {
    const providerStep = stepOf(provider);
    const consumerStep = stepOf(consumer);
    if (cycleMembers.has(consumer) && cycleMembers.has(provider) && reaches(provider, consumer)) {
      return { blocking: true, text: `⛔ Blocker: circular dependency — ${name(provider)} also requires ${name(consumer)}, so no installation order satisfies it. See Circular Dependencies.` };
    }
    if (!providerStep) {
      return { blocking: true, text: `⛔ Blocker: provider ${name(provider)} is blocked and has no installation step. Resolve its blockers (see Blocked Solutions) and regenerate.` };
    }
    if (!consumerStep) {
      return { blocking: false, text: `✅ Resolved by installation order: ${name(provider)} is installed at step ${providerStep}. ⚠️ ${name(consumer)} is blocked for other reasons (see Blocked Solutions).` };
    }
    return { blocking: false, text: `✅ Resolved by installation order: ${name(provider)} (step ${providerStep}) is installed before ${name(consumer)} (step ${consumerStep}).` };
  };
  const selectedDependencyRows = [...selectedPairs.values()].map(({ consumer, provider, items }) => ({
    ...pairStatus(consumer, provider),
    row: [name(consumer), stepLabel(consumer), name(provider), stepLabel(provider),
      unique(items.map((item) => describeRequired(item.dependency))).join('; '), unique(items.map((item) => item.reason)).join(' ')],
  })).sort((left, right) => Number(right.blocking) - Number(left.blocking)
    || left.row[0].localeCompare(right.row[0]) || left.row[2].localeCompare(right.row[2]));
  const blockingSelectedCount = selectedDependencyRows.filter((entry) => entry.blocking).length;
  const resolvedRows = selectedDependencyRows.map((entry) => [entry.text, ...entry.row]);
  const includedRows = group('included').map((items) => [items[0].consumer, String(unique(items.map((item) => describeRequired(item.dependency))).length),
    unique(items.map((item) => describeRequired(item.dependency))).join('; ')]);
  const platformRows = group('platform').map((items) => [items[0].consumer, unique(items.map((item) => describeRequired(item.dependency))).join('; ')]);
  const environmentGroups = new Map<string, string[][]>();
  environmentRows.forEach((row) => environmentGroups.set(row[0], [...(environmentGroups.get(row[0]) ?? []), row]));
  const environmentTable = [...environmentGroups.entries()].map(([owner, rows]) => [owner,
    unique(rows.map((row) => row[1])).join('; '), unique(rows.map((row) => row[2])).join(', '), unique(rows.map((row) => row[3])).join(' ')]);
  const searchCount = (status: NonNullable<MissingDependency['environmentSolutions']>['status'] | 'unsearched') =>
    analysis.resolutions.filter(({ dependency }) => (dependency.environmentSolutions?.status ?? 'unsearched') === status).length;
  const searchRows = analysis.resolutions.map(({ consumer, dependency, status }) => [
    consumer, describeDependent(dependency), dependency.dependentId || 'Not supplied',
    describeRequired(dependency), dependency.requiredId || 'Not supplied',
    DEPENDENCY_STATUS_LABELS[status], describeDependencyLocations(dependency),
  ]);
  const locationGroups = new Map<string, { solution: string; managed: string; required: Set<string>; consumers: Set<string>; order: number }>();
  analysis.resolutions.filter((resolution) => resolution.status === 'missing').forEach(({ consumer, dependency }) => {
    const providers = environmentProviders(dependency);
    const search = dependency.environmentSolutions;
    const targets = providers.map((provider) => ({ key: `solution|${dependencyKey(provider.uniqueName)}`, solution: describeEnvironmentSolution(provider, { includeManagement: false }),
      managed: provider.isManaged === undefined ? 'Unknown' : provider.isManaged ? 'Managed' : 'Unmanaged', order: 0 }));
    if (!providers.length) {
      if (!search) targets.push({ key: 'unsearched', solution: 'Not searched (offline ZIP input)', managed: '–', order: 3 });
      else if (search.status === 'complete' && search.solutions.length) {
        targets.push({ key: 'noninstallable', solution: 'Only Active/Default or table-shell membership found', managed: '–', order: 1 });
      } else if (search.status === 'complete') {
        targets.push({ key: 'none', solution: 'No matching source-environment solution membership found (current permissions)', managed: '–', order: 1 });
      } else if (search.status === 'partial') {
        targets.push({ key: 'partial', solution: 'Parent-table search incomplete — see Diagnostics', managed: '–', order: 2 });
      } else {
        targets.push({ key: 'unavailable', solution: 'Search unavailable or not searchable — see Diagnostics', managed: '–', order: 2 });
      }
    }
    if (search?.status === 'partial' && providers.length) {
      targets.push({ key: 'partial', solution: 'Parent-table search incomplete — see Diagnostics', managed: '–', order: 2 });
    }
    targets.forEach((target) => {
      const entry = locationGroups.get(target.key) ?? { solution: target.solution, managed: target.managed, required: new Set<string>(), consumers: new Set<string>(), order: target.order };
      entry.required.add(describeRequired(dependency));
      entry.consumers.add(consumer);
      locationGroups.set(target.key, entry);
    });
  });
  const locationRows = [...locationGroups.values()]
    .sort((left, right) => left.order - right.order || left.solution.localeCompare(right.solution))
    .map((entry) => [entry.solution, entry.managed, [...entry.consumers].sort().join(', '), String(entry.required.size), [...entry.required].sort().join('; ')]);
  analysis.notes.forEach((note) => notes.add(note));

  return {
    analysis, selected, prerequisites, prerequisiteEdges, blockers, blockerDetails, cycleMembers,
    installable, ...graph, missingRows, environmentTable, targetPrerequisites, templateRows, inferredReferences, notes, circularRows,
    selectedDependencyRows, blockingSelectedCount, resolvedRows, includedRows, platformRows,
    searchRows, locationRows, count, searchCount, stepOf, stepLabel,
  };
}

export type InstallationAnalysis = ReturnType<typeof analyzeInstallation>;

export type InstallationAnalysisData = Omit<InstallationAnalysis, 'analysis' | 'count' | 'searchCount' | 'stepOf' | 'stepLabel'> & {
  analysis: Pick<InstallationAnalysis['analysis'], 'solutions' | 'resolutions' | 'notes'>;
};

/** Transport only graph/evidence data; lookup functions are restored locally. */
export function installationAnalysisData(plan: InstallationAnalysis): InstallationAnalysisData {
  return {
    analysis: { solutions: plan.analysis.solutions, resolutions: plan.analysis.resolutions, notes: plan.analysis.notes },
    selected: plan.selected, prerequisites: plan.prerequisites,
    prerequisiteEdges: plan.prerequisiteEdges, blockers: plan.blockers, blockerDetails: plan.blockerDetails,
    cycleMembers: plan.cycleMembers, installable: plan.installable,
    ids: plan.ids, cycles: plan.cycles, readiness: plan.readiness,
    missingRows: plan.missingRows, environmentTable: plan.environmentTable,
    targetPrerequisites: plan.targetPrerequisites, templateRows: plan.templateRows,
    inferredReferences: plan.inferredReferences, notes: plan.notes, circularRows: plan.circularRows,
    selectedDependencyRows: plan.selectedDependencyRows, blockingSelectedCount: plan.blockingSelectedCount,
    resolvedRows: plan.resolvedRows, includedRows: plan.includedRows, platformRows: plan.platformRows,
    searchRows: plan.searchRows, locationRows: plan.locationRows,
  };
}

export function restoreInstallationAnalysis(data: InstallationAnalysisData): InstallationAnalysis {
  let indexedAnalysis: InstallationAnalysis['analysis'] | undefined;
  const index = () => indexedAnalysis ??= analyzeDependencies(data.analysis.solutions);
  const stepOf = (solution: ParsedSolution) => {
    const index = data.installable.indexOf(solution);
    return index < 0 ? undefined : index + 1;
  };
  return {
    ...data,
    analysis: {
      ...data.analysis,
      classify: (consumer, dependency) => index().classify(consumer, dependency),
      solutionsNamed: (name) => index().solutionsNamed(name),
    },
    count: (status) => data.analysis.resolutions.filter((resolution) => resolution.status === status).length,
    searchCount: (status) => data.analysis.resolutions.filter(({ dependency }) => (dependency.environmentSolutions?.status ?? 'unsearched') === status).length,
    stepOf,
    stepLabel: (solution) => {
      const step = stepOf(solution);
      return step ? `Step ${step}` : 'Blocked';
    },
  };
}

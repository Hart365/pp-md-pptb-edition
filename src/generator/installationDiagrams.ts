import type { ParsedSolution } from '../types/solution';
import { describeRequired, isSourceContainer } from './dependencyAnalysis';
import { renderBoundedFlowcharts, type FlowchartEdge, type FlowchartNode } from './flowchartDiagram';
import type { InstallationAnalysis } from './installationAnalysis';

const short = (value: string, limit = 54) => {
  const characters = Array.from(value);
  return characters.length > limit ? `${characters.slice(0, limit - 3).join('')}...` : value;
};

function solutionLabel(plan: InstallationAnalysis, solution: ParsedSolution): string {
  const step = plan.stepOf(solution);
  const cycle = plan.cycles.find((entry) => entry.members.includes(solution));
  const state = cycle ? `${cycle.id} member` : step ? `Step ${step}` : 'Blocked';
  return `${short(solution.metadata.uniqueName)} / v${short(solution.metadata.version, 20)} / ${solution.metadata.isManaged ? 'managed' : 'unmanaged'} / ${state}`;
}

function selectedEdges(plan: InstallationAnalysis, included: Set<ParsedSolution>): FlowchartEdge[] {
  const pairs = new Map<string, FlowchartEdge>();
  plan.prerequisiteEdges.forEach(({ provider, consumer, reason }) => {
    if (!included.has(provider) || !included.has(consumer)) return;
    const from = plan.ids.get(provider)!;
    const to = plan.ids.get(consumer)!;
    const key = JSON.stringify([from, to, reason]);
    pairs.set(key, {
      from, to,
      label: reason === 'Inferred email template reference' ? 'Inferred template reference'
        : reason === 'Import dependency' ? 'Import dependency' : 'Declared solution dependency',
      contextual: reason === 'Inferred email template reference',
      emphasized: reason === 'Import dependency',
    });
  });
  return [...pairs.values()];
}

function selectedNodes(plan: InstallationAnalysis, solutions: ParsedSolution[]): FlowchartNode[] {
  return solutions.map((solution) => ({ key: plan.ids.get(solution)!, label: solutionLabel(plan, solution) }));
}

/** Adds visual views; the guide's text tables remain the complete, accessible source. */
export function installationDiagramSection(plan: InstallationAnalysis): string[] {
  const lines = [
    '## Installation Dependency Diagrams', '',
    'These diagrams summarise the selected solutions and the evidence in the tables above. They may appear in a companion diagram document. Arrows point from the prerequisite/provider to the dependent/consumer. Solid lines denote declared solution prerequisites, thick lines denote component import dependencies, and dotted lines denote inferred references, target checks or explicitly labelled source membership. Inferred references are not declared import prerequisites.', '',
    '### Selected-solution dependency map', '',
    'Selected nodes identify a solution variant and its numbered step or blocked status. Target-environment prerequisites are separate verification items, not numbered selected solutions. Source-environment candidates do not establish target availability.', '',
  ];
  const overviewNodes = selectedNodes(plan, plan.selected);
  const overviewEdges = selectedEdges(plan, new Set(plan.selected));
  const targets = new Map<string, FlowchartNode>();
  plan.targetPrerequisites.forEach((prerequisite) => {
    const key = JSON.stringify(['target', prerequisite.owner, prerequisite.required]);
    targets.set(key, {
      key,
      label: `${short(prerequisite.owner)} / ${short(prerequisite.required)} / verify in target`,
      group: 'Verify in target environment',
    });
    overviewEdges.push({ from: key, to: plan.ids.get(prerequisite.consumer)!, label: 'verify in target', contextual: true });
  });
  overviewNodes.push(...targets.values());
  lines.push(...renderBoundedFlowcharts(
    'Selected solution dependencies',
    'Arrows point from prerequisite provider to dependent consumer. Target prerequisites are verification items, not numbered solutions.',
    overviewNodes,
    overviewEdges,
  ));

  lines.push('### Dependency readiness layers', '',
    'Layers group unblocked solutions by their selected prerequisites. A layer does not authorise parallel imports: follow the numbered installation order and wait for each import to finish.', '');
  if (plan.installable.length) {
    const nodes = selectedNodes(plan, plan.installable).map((node, index) => ({
      ...node,
      group: `Readiness layer ${plan.readiness.get(plan.installable[index])}`,
    }));
    lines.push(...renderBoundedFlowcharts(
      'Dependency readiness layers',
      'Solutions are grouped by prerequisite readiness. The numbered installation order remains sequential.',
      nodes,
      selectedEdges(plan, new Set(plan.installable)),
    ));
  } else {
    lines.push('No selected solution currently has a safe numbered installation step.', '');
  }

  lines.push('### Circular dependencies and downstream impact', '',
    'Cycle members are explicitly labelled. Other shown solutions are downstream of at least one cycle and do not become cycle members merely because they wait for it.', '');
  if (plan.cycles.length) {
    const shownCycles = plan.cycles.slice(0, 8);
    const limitPerCycle = Math.max(1, Math.floor(8 / shownCycles.length));
    shownCycles.forEach((cycle) => {
      const affected = new Set([...cycle.members, ...cycle.waiting]);
      const affectedSolutions = plan.selected.filter((solution) => affected.has(solution));
      const nodes = selectedNodes(plan, affectedSolutions).map((node, index) => {
        const solution = affectedSolutions[index];
        const otherMembership = plan.cycles.find((entry) => entry.members.includes(solution));
        const detail = cycle.members.includes(solution) ? `${cycle.id} member`
          : `Downstream of ${cycle.id}${otherMembership ? `; also ${otherMembership.id} member` : ''}`;
        return { ...node, label: `${solutionLabel(plan, solution)} / ${detail}` };
      });
      lines.push(`#### ${cycle.id}`, '');
      lines.push(...renderBoundedFlowcharts(
        `${cycle.id} and downstream impact`,
        'Cycle members are labelled separately from downstream solutions. Arrows point from prerequisite to consumer.',
        nodes,
        selectedEdges(plan, affected),
        limitPerCycle,
      ));
    });
    if (plan.cycles.length > shownCycles.length) {
      lines.push(`Showing ${shownCycles.length} of ${plan.cycles.length} cycle groups. The Circular Dependencies and Blocked Solutions tables and Excel worksheets retain all groups.`, '');
    }
  } else {
    lines.push('No selected-solution dependency cycles were detected.', '');
  }

  lines.push('### Import blockers and source evidence', '',
    'Blocker arrows show an issue affecting a selected solution; prerequisite arrows use the evidence styles described above. Dotted source-membership arrows do not prove package contents or target availability. Active/Default containers and table shells are explicitly labelled and are not assumed to be installable providers.', '');
  const blocked = plan.selected.filter((solution) => plan.blockers.has(solution));
  if (blocked.length) {
    const nodes = selectedNodes(plan, blocked);
    const edges = selectedEdges(plan, new Set(blocked));
    plan.blockerDetails.filter((blocker) => blocker.kind === 'direct' || blocker.kind === 'undetermined')
      .forEach((blocker, index) => {
        const key = `blocker:${index}`;
        const component = blocker.dependency ? ` / ${short(describeRequired(blocker.dependency))}` : '';
        nodes.push({ key, label: `Blocker: ${short(blocker.reason)}${component}` });
        edges.push({ from: key, to: plan.ids.get(blocker.solution)!, label: 'blocks' });
        const search = blocker.dependency?.environmentSolutions;
        if (search?.status !== 'complete' && search?.status !== 'partial') return;
        search.solutions.forEach((source, sourceIndex) => {
          const sourceKey = `source:${index}:${sourceIndex}`;
          const qualifier = [
            source.tableShellOnly ? 'table shell only' : 'source membership',
            ...(isSourceContainer(source.uniqueName) ? ['source container only'] : []),
            ...(search.status === 'partial' ? ['search incomplete'] : []),
          ].join(' / ');
          nodes.push({ key: sourceKey, label: `${short(source.uniqueName)} / ${qualifier}` });
          edges.push({ from: sourceKey, to: key, label: 'source membership only', contextual: true });
        });
      });
    lines.push(...renderBoundedFlowcharts(
      'Import blockers and source evidence',
      'Arrows show blockers and blocked prerequisites. Dotted source-membership arrows do not establish target availability.',
      nodes,
      edges,
    ));
  } else {
    lines.push('No selected solutions are blocked by the evaluated prerequisites.', '');
  }
  return lines;
}

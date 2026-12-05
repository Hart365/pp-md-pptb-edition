import { describe, expect, it } from 'vitest';
import type { MissingDependency, ParsedSolution } from '../types/solution';
import { splitDiagramsDocument } from './documentSplitter';
import { renderBoundedFlowcharts } from './flowchartDiagram';
import { analyzeInstallation, generateInstallationMarkdown, renderInstallationMarkdown } from './localDocumentation';

function solution(uniqueName: string, version = '1.0'): ParsedSolution {
  return {
    metadata: { uniqueName, displayName: uniqueName, version, publisherName: 'Test', isManaged: false },
    entities: [], optionSets: [], forms: [], views: [], processes: [], apps: [], webResources: [],
    securityRoles: [], fieldSecurityProfiles: [], connectionReferences: [], environmentVariables: [],
    emailTemplates: [], reports: [], dashboards: [], pluginAssemblies: [], warnings: [],
    agents: [], aiModels: [], desktopFlows: [], dataflows: [], customApis: [], offlineProfiles: [],
    missingDependencies: [],
  };
}

function prerequisite(...names: string[]) {
  return names.map((solutionName) => ({ solutionName }));
}

function missing(overrides: Partial<MissingDependency> = {}): MissingDependency {
  return {
    dependentName: 'Form', dependentType: 'Form', requiredName: 'new_missing', requiredType: 'Column',
    requiredParent: 'new_table', tableLogicalNames: [], ...overrides,
  };
}

describe('shared installation analysis', () => {
  it('does not repeat management in labels when a source-membership table already has a type column', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [missing({
      environmentSolutions: { status: 'complete', solutions: [
        { solutionId: 'managed', uniqueName: 'ManagedProvider', displayName: 'Managed Provider', version: '2.0', isManaged: true },
        { solutionId: 'unmanaged', uniqueName: 'UnmanagedProvider', version: '1.0', isManaged: false },
        { solutionId: 'unknown', uniqueName: 'UnknownProvider', version: '3.0' },
      ] },
    })];
    const plan = analyzeInstallation([consumer]);
    expect(plan.locationRows.map((row) => row.slice(0, 2))).toEqual([
      ['Managed Provider (ManagedProvider) v2.0', 'Managed'], ['UnknownProvider v3.0', 'Unknown'], ['UnmanagedProvider v1.0', 'Unmanaged'],
    ]);
    // Narrative evidence still needs management because it has no separate type column.
    expect(plan.missingRows.flat().join(' ')).toContain('Managed Provider (ManagedProvider) v2.0, managed');
  });
  it('reports an empty selection without claiming that dependencies were checked', () => {
    const plan = analyzeInstallation([]);
    const guide = renderInstallationMarkdown(plan, { includeDiagrams: true });

    expect(plan.selected).toEqual([]);
    expect(plan.installable).toEqual([]);
    expect(plan.cycles).toEqual([]);
    expect(guide).toContain('No solutions were selected; there is no installation order to calculate.');
    expect(guide).toContain('No prerequisites were evaluated because no solutions were selected.');
    expect(guide).not.toContain('No missing dependencies were found.');
    expect(guide).not.toContain('```mermaid');
  });

  it('creates a single ready step and diagram for a solution without prerequisites', () => {
    const only = solution('only');
    const plan = analyzeInstallation([only]);
    const guide = renderInstallationMarkdown(plan, { includeDiagrams: true });

    expect(plan.installable).toEqual([only]);
    expect(plan.readiness.get(only)).toBe(0);
    expect(plan.prerequisiteEdges).toEqual([]);
    expect(plan.cycles).toEqual([]);
    expect(guide).toContain('| 1 | only | 1.0 | No selected prerequisites | Ready |');
    expect(guide).toContain('only / v1.0 / unmanaged / Step 1');
  });

  it('retains the sequential order while computing zero-based readiness layers for a diamond and independent branch', () => {
    const [base, left, right, top, independent] = ['base', 'left', 'right', 'top', 'independent'].map((name) => solution(name));
    left.metadata.dependencies = prerequisite('base');
    right.metadata.dependencies = prerequisite('base');
    top.metadata.dependencies = prerequisite('left', 'right');

    const plan = analyzeInstallation([top, right, left, base, independent]);
    expect(plan.installable.map((item) => item.metadata.uniqueName)).toEqual(['base', 'independent', 'left', 'right', 'top']);
    expect(plan.installable.map((item) => plan.readiness.get(item))).toEqual([0, 0, 1, 1, 2]);
    expect(plan.prerequisiteEdges.map(({ provider, consumer }) => [provider.metadata.uniqueName, consumer.metadata.uniqueName]))
      .toEqual(expect.arrayContaining([['base', 'left'], ['base', 'right'], ['left', 'top'], ['right', 'top']]));

    const without = renderInstallationMarkdown(plan);
    const withDiagrams = renderInstallationMarkdown(plan, { includeDiagrams: true });
    expect(without).toContain('| 0 | base | 1.0 | 1 | No selected prerequisites | Ready |');
    expect(without).toContain('not permission to import in parallel');
    expect(without).not.toContain('```mermaid');
    expect(withDiagrams).toContain('accTitle: Selected solution dependencies');
    expect(withDiagrams).toContain('accTitle: Dependency readiness layers');
    expect(withDiagrams).toContain('arrows point from the prerequisite/provider'.replace('arrows', 'Arrows'));
    expect(withDiagrams).not.toContain("%%{ init: { 'theme':");
    expect(generateInstallationMarkdown([top, right, left, base, independent], { includeDiagrams: true })).toBe(withDiagrams);
  });

  it('identifies separate strongly connected groups without classifying downstream solutions as cycle members', () => {
    const [a, b, c, d, afterA, afterC, independent] = ['a', 'b', 'c', 'd', 'afterA', 'afterC', 'independent'].map((name) => solution(name));
    a.metadata.dependencies = prerequisite('b');
    b.metadata.dependencies = prerequisite('a');
    c.metadata.dependencies = prerequisite('d');
    d.metadata.dependencies = prerequisite('c');
    afterA.metadata.dependencies = prerequisite('a');
    afterC.metadata.dependencies = prerequisite('c');
    const plan = analyzeInstallation([a, b, c, d, afterA, afterC, independent]);

    expect(plan.cycles.map((cycle) => cycle.members.map((item) => item.metadata.uniqueName))).toEqual([['a', 'b'], ['c', 'd']]);
    expect(plan.cycles.map((cycle) => cycle.waiting.map((item) => item.metadata.uniqueName))).toEqual([['afterA'], ['afterC']]);
    expect(plan.cycleMembers.has(afterA)).toBe(false);
    expect(plan.blockerDetails.find((entry) => entry.solution === afterA)?.kind).toBe('waiting');
    expect(plan.installable).toEqual([independent]);
    expect(plan.cycles.every((cycle) => cycle.edges.length === 2)).toBe(true);

    const guide = renderInstallationMarkdown(plan, { includeDiagrams: true });
    expect(guide).toContain('#### Cycle 1');
    expect(guide).toContain('#### Cycle 2');
    expect(guide).toContain('Downstream of Cycle 1');
    const split = splitDiagramsDocument(guide, 'Installation Diagrams');
    expect(split.mainMarkdown).toContain('## Circular Dependencies');
    expect(split.mainMarkdown).toContain('Waits for blocked prerequisite');
    expect(split.mainMarkdown).not.toContain('## Installation Dependency Diagrams');
    expect(split.mainMarkdown).not.toContain('These diagrams summarise the selected solutions');
    expect(split.mainMarkdown).not.toContain('```mermaid');
    expect(split.diagramsMarkdown).toContain('## Installation Dependency Diagrams');
    expect(split.diagramsMarkdown).toContain('accTitle: Cycle 1 and downstream impact');
  });

  it('keeps stable typed identities for same-named variants and preserves direct and propagated blockers', () => {
    const first = solution('same', '1.0');
    const second = solution('same', '2.0');
    const provider = solution('provider', '1.0');
    const consumer = solution('consumer');
    consumer.metadata.dependencies = [{ solutionName: 'provider', version: '2.0', versionSource: 'minimum' }];
    const downstream = solution('downstream');
    downstream.metadata.dependencies = prerequisite('consumer');
    const unavailable = solution('unavailable');
    unavailable.missingDependencies = undefined;
    unavailable.missingDependenciesError = 'Raw error must not be exposed';

    const inputs = [consumer, downstream, first, second, provider, unavailable];
    const plan = analyzeInstallation(inputs);
    const reordered = analyzeInstallation([...inputs].reverse());
    expect(plan.ids.get(first)).not.toBe(plan.ids.get(second));
    expect(plan.ids.get(first)).toBe(reordered.ids.get(first));
    expect(plan.ids.get(second)).toBe(reordered.ids.get(second));
    expect(plan.blockers.get(first)?.join(' ')).toContain('Several variants');
    expect(plan.blockers.get(second)?.join(' ')).toContain('Several variants');
    expect(plan.blockerDetails.find((entry) => entry.solution === consumer)?.reason).toContain('2.0 or later');
    expect(plan.blockerDetails.find((entry) => entry.solution === downstream)?.kind).toBe('waiting');
    expect(plan.blockers.get(unavailable)?.join(' ')).toContain('unavailable or incomplete');
    expect(plan.installable).toEqual([provider]);
    expect(renderInstallationMarkdown(plan, { includeDiagrams: true })).not.toContain('Raw error must not be exposed');
  });

  it('keeps inferred template references distinct from declared import prerequisites and excludes self edges', () => {
    const provider = solution('provider');
    provider.entities = [{ name: 'new_table', logicalName: 'new_table', isCustom: true, attributes: [], relationships: [] }];
    const consumer = solution('consumer');
    consumer.emailTemplates = [{ name: 'Welcome', entityLogicalName: 'new_table' }];
    const local = solution('local');
    local.entities = [{ name: 'new_local', logicalName: 'new_local', isCustom: true, attributes: [], relationships: [] }];
    local.emailTemplates = [{ name: 'Local', entityLogicalName: 'new_local' }, { name: 'Review', entityLogicalName: 'new_unknown' }];

    const plan = analyzeInstallation([provider, consumer, local]);
    expect(plan.prerequisiteEdges).toEqual([expect.objectContaining({ provider, consumer, reason: 'Inferred email template reference' })]);
    expect(plan.inferredReferences.map((entry) => entry.status)).toEqual(expect.arrayContaining(['selected', 'included', 'missing']));
    expect(plan.blockers.has(local)).toBe(false);
    expect(plan.cycles).toEqual([]);
    const guide = renderInstallationMarkdown(plan, { includeDiagrams: true });
    expect(guide).toContain('not a declared import prerequisite');
    expect(guide).toContain('not treated as a missing import prerequisite');
    expect(guide).toContain('-.->|"Inferred template reference"|');
  });

  it('separates target checks, partial source candidates, containers and table shells from selected providers', () => {
    const consumer = solution('consumer');
    consumer.metadata.dependencies = prerequisite('msdyn_platform');
    consumer.missingDependencies = [missing({
      requiredId: 'column-id',
      environmentSolutions: { status: 'partial', solutions: [
        { solutionId: 'active', uniqueName: 'Active' },
        { solutionId: 'shell', uniqueName: 'Shell', tableShellOnly: true },
        { solutionId: 'other', uniqueName: 'Other', isManaged: false },
      ] },
    })];
    const plan = analyzeInstallation([consumer]);
    expect(plan.prerequisiteEdges).toHaveLength(0);
    expect(plan.targetPrerequisites).toHaveLength(1);
    expect(plan.blockerDetails).toEqual([expect.objectContaining({ kind: 'direct', dependency: expect.objectContaining({ requiredId: 'column-id' }) })]);
    const guide = renderInstallationMarkdown(plan, { includeDiagrams: true });
    expect(guide).toContain('Verify in target environment');
    expect(guide).toContain('source container only');
    expect(guide).toContain('table shell only');
    expect(guide).toContain('search incomplete');
    expect(guide).toContain('do not prove package contents or target availability');
  });
});

describe('bounded flowchart rendering', () => {
  it('bounds every part and preserves all connections when within the view limit', () => {
    const nodes = Array.from({ length: 100 }, (_, index) => ({ key: `key-${index}`, label: `Node ${index}` }));
    const edges = nodes.slice(1).map((node, index) => ({ from: nodes[index].key, to: node.key, label: 'requires' }));
    const markdown = renderBoundedFlowcharts('Large graph', 'Connections are listed in the table.', nodes, edges).join('\n');
    const charts = [...markdown.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((match) => match[1]);
    expect(charts.length).toBeGreaterThan(1);
    expect(charts.length).toBeLessThanOrEqual(8);
    charts.forEach((chart) => {
      expect([...chart.matchAll(/^\s*n\d+\["/gm)].length).toBeLessThanOrEqual(24);
      expect([...chart.matchAll(/^\s*n\d+ -->/gm)].length).toBeLessThanOrEqual(36);
    });
    expect(charts.reduce((sum, chart) => sum + [...chart.matchAll(/^\s*n\d+ -->/gm)].length, 0)).toBe(99);
    expect(markdown).toContain('Some nodes can appear in more than one part');
  });

  it('reports omitted parts and prevents untrusted labels from becoming Mermaid syntax', () => {
    const nodes = Array.from({ length: 500 }, (_, index) => ({
      key: `key-${index}`, label: index ? `Node ${index}` : 'Ångström " ]\nInjected --> Node | `tick`',
    }));
    const markdown = renderBoundedFlowcharts('Inventory', 'The table is complete.', nodes, []).join('\n');
    expect([...markdown.matchAll(/```mermaid/g)]).toHaveLength(8);
    expect(markdown).toContain('Showing 8 of 21 diagram parts');
    expect(markdown).toContain('Ångström');
    expect(markdown).not.toMatch(/\nInjected -->/);
    expect(markdown).not.toContain('`tick`');
  });
});

import type { ParsedSolution } from '../types/solution';
import { renderBoundedFlowcharts, type FlowchartEdge, type FlowchartNode } from './flowchartDiagram';
import { heading, mdEscape } from './markdownFormatting';
import type { DocumentationScope } from './markdownGenerator';
import { isDocumentedApp } from './solutionConsolidator';

interface InventoryEntry {
  category: string;
  count: number;
}

interface RecordedReference {
  sourceKey: string;
  sourceType: string;
  sourceName: string;
  targetType: string;
  targetName: string;
  evidence: Set<string>;
}

const short = (value: string) => {
  const characters = Array.from(value);
  return characters.length > 65 ? `${characters.slice(0, 62).join('')}...` : value;
};

/** Builds only from documented inventories and explicitly collected static references. */
export function solutionVisualSections(solution: ParsedSolution, scope: DocumentationScope, includeDiagrams: boolean) {
  const documentedApps = solution.apps.filter(isDocumentedApp);
  const inventory: InventoryEntry[] = [
    { category: 'Tables', count: solution.entities.filter((entity) => !entity.enrichedFromDataverse).length },
    { category: 'Choice definitions', count: solution.optionSets.length },
    { category: 'Forms', count: solution.forms.length },
    { category: 'Views', count: solution.views.length },
    ...(scope.flows ? [{ category: 'Processes and flows', count: solution.processes.length }] : []),
    ...(scope.apps ? [{ category: 'Apps', count: documentedApps.length }] : []),
    ...(scope.modernArtifacts ? [
      { category: 'Agents', count: solution.agents.length },
      { category: 'AI models', count: solution.aiModels.length },
      { category: 'Desktop flows', count: solution.desktopFlows.length },
      { category: 'Dataflows', count: solution.dataflows.length },
      { category: 'Custom APIs', count: solution.customApis.length },
      { category: 'Offline profiles', count: solution.offlineProfiles.length },
    ] : []),
    ...(scope.webResources ? [{ category: 'Web resources', count: solution.webResources.length }] : []),
    ...(scope.security ? [
      { category: 'Security roles', count: solution.securityRoles.length },
      { category: 'Column security profiles', count: solution.fieldSecurityProfiles.length },
    ] : []),
    ...(scope.integration ? [
      { category: 'Connection references', count: solution.connectionReferences.length },
      { category: 'Environment variables', count: solution.environmentVariables.length },
      { category: 'Email templates', count: solution.emailTemplates.length },
    ] : []),
    ...(scope.reports ? [
      { category: 'Reports', count: solution.reports.length },
      { category: 'Dashboards', count: solution.dashboards.length },
    ] : []),
    ...(scope.plugins ? [{ category: 'Plugin assemblies', count: solution.pluginAssemblies.length }] : []),
  ].filter((entry) => entry.count > 0);

  const inventoryLines = inventory.length ? [
    heading(2, 'Solution Component Inventory'), '',
    'Counts are entries in the documented, in-scope component lists after collection and any peer gap filling or consolidation. They are not deployed-record counts, proof of package completeness, or necessarily unique components across solutions. Table entries can be shells. Categories without collected entries are omitted, not asserted to be absent.', '',
    '| Component category | Documented entries |',
    '| --- | --- |',
    ...inventory.map((entry) => `| ${mdEscape(entry.category)} | ${entry.count} |`),
    '',
  ] : [];
  if (inventory.length && includeDiagrams) {
    const sorted = [...inventory].sort((left, right) => right.count - left.count || left.category.localeCompare(right.category));
    const slices = sorted.length > 6
      ? [...sorted.slice(0, 5), { category: 'Other documented categories', count: sorted.slice(5).reduce((sum, entry) => sum + entry.count, 0) }]
      : sorted;
    inventoryLines.push(
      'The chart compares documented entries in these typed lists; the table above gives the full category breakdown.', '',
      '```mermaid',
      'pie showData',
      '  accTitle: Documented component entries by category',
      '  accDescr: The accompanying table gives the complete documented entry counts and collection limitations.',
      ...slices.map((entry) => `  "${entry.category}": ${entry.count}`),
      '```', '',
    );
  }

  const references = new Map<string, RecordedReference>();
  const add = (sourceKey: string, sourceType: string, sourceName: string, targetType: string, targetName: string | undefined, evidence: string) => {
    const target = targetName?.trim();
    if (!target) return;
    const key = JSON.stringify([sourceKey, targetType, target.toLowerCase()]);
    const entry = references.get(key) ?? { sourceKey, sourceType, sourceName, targetType, targetName: target, evidence: new Set<string>() };
    entry.evidence.add(evidence);
    references.set(key, entry);
  };
  solution.forms.forEach((form, index) => add(`form:${index}`, 'Form', form.displayName || form.name, 'Table', form.entityLogicalName, 'Form table'));
  solution.views.forEach((view, index) => add(`view:${index}`, 'View', view.displayName || view.name, 'Table', view.entityLogicalName, 'View table'));
  if (scope.apps) documentedApps.forEach((app, index) => {
    const key = `app:${index}`;
    const name = app.displayName || app.name || app.uniqueName;
    app.entities?.forEach((table) => add(key, 'App', name, 'Table', table, 'App table reference'));
    if (scope.integration) app.connectors?.forEach((connector) => add(key, 'App', name, 'Connector', connector, 'App connector reference'));
  });
  if (scope.flows) solution.processes.forEach((process, index) => {
    const key = `process:${index}`;
    const name = process.displayName || process.name || process.uniqueName;
    add(key, 'Process', name, 'Table', process.primaryEntity, 'Primary table');
    process.relatedEntities?.forEach((table) => add(key, 'Process', name, 'Table', table, 'Referenced table'));
    if (scope.integration) {
      process.flowConnectors?.forEach((connector) => add(key, 'Process', name, 'Connector', connector, 'Extracted connector reference'));
      process.flowConnectionReferences?.forEach((reference) => add(key, 'Process', name, 'Connection reference', reference, 'Extracted connection reference'));
      process.flowEnvironmentVariables?.forEach((variable) => add(key, 'Process', name, 'Environment variable', variable, 'Extracted environment-variable reference'));
    }
  });
  if (scope.modernArtifacts && scope.integration) solution.agents.forEach((agent, index) =>
    agent.connectors?.forEach((connector) => add(`agent:${index}`, 'Agent', agent.displayName || agent.name, 'Connector', connector, 'Agent connector reference')));
  if (scope.plugins) solution.pluginAssemblies.forEach((assembly, assemblyIndex) => assembly.steps.forEach((step, stepIndex) =>
    add(`plugin:${assemblyIndex}:${stepIndex}`, 'Plugin step', `${assembly.assemblyName} / ${step.name}`, 'Table', step.primaryEntity, 'Registered primary table')));

  const recorded = [...references.values()].sort((left, right) =>
    `${left.sourceType}:${left.sourceName}:${left.targetType}:${left.targetName}`
      .localeCompare(`${right.sourceType}:${right.sourceName}:${right.targetType}:${right.targetName}`));
  const referenceLines = recorded.length ? [
    heading(2, 'Recorded Artifact References'), '',
    'These are explicit static references in the collected metadata, not execution order, verified deployments, access grants, or installation prerequisites. Only enabled documentation scopes and available reference fields are shown; a missing reference is not proof that none exists.', '',
    '| Artefact type | Artefact | Reference type | Referenced item | Evidence |',
    '| --- | --- | --- | --- | --- |',
    ...recorded.map((entry) => `| ${[entry.sourceType, entry.sourceName, entry.targetType, entry.targetName, [...entry.evidence].join('; ')].map(mdEscape).join(' | ')} |`),
    '',
  ] : [];
  if (recorded.length && includeDiagrams) {
    const nodes = new Map<string, FlowchartNode>();
    const edges: FlowchartEdge[] = [];
    recorded.forEach((entry) => {
      const targetKey = JSON.stringify(['reference', entry.targetType, entry.targetName.toLowerCase()]);
      nodes.set(entry.sourceKey, { key: entry.sourceKey, label: `${entry.sourceType}: ${short(entry.sourceName)}` });
      nodes.set(targetKey, { key: targetKey, label: `${entry.targetType}: ${short(entry.targetName)}` });
      edges.push({ from: entry.sourceKey, to: targetKey, label: 'recorded reference' });
    });
    referenceLines.push('Arrows point from the documented artefact to the item it references; they do not represent runtime execution or import order.', '');
    referenceLines.push(...renderBoundedFlowcharts(
      'Recorded artifact references',
      'Arrows point from a documented artifact to an explicitly recorded reference. The accompanying table contains the complete evidence.',
      [...nodes.values()],
      edges,
    ));
  }
  return { inventory: inventoryLines.join('\n'), references: referenceLines.join('\n') };
}

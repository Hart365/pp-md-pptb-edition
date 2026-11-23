import type { MissingDependency, ParsedSolution } from '../types/solution';
import { collectMissingDependencies, dependencyComponentType, isTableSubcomponent } from './missingDependencies';

export type DependencyStatus = 'included' | 'selected' | 'platform' | 'environment' | 'missing';

export const DEPENDENCY_STATUS_LABELS: Record<DependencyStatus, string> = {
  included: 'Included in this solution',
  selected: 'Provided by selected solution',
  platform: 'Standard platform component',
  environment: 'Target environment prerequisite',
  missing: 'Missing',
};

export interface DependencyResolution {
  consumer: string;
  consumerSolution: ParsedSolution;
  dependency: MissingDependency;
  status: DependencyStatus;
  providers: ParsedSolution[];
  owner?: string;
  reason: string;
}

export interface DependencyAnalysis {
  solutions: ParsedSolution[];
  resolutions: DependencyResolution[];
  notes: string[];
  classify: (consumer: ParsedSolution, dependency: MissingDependency) =>
    Omit<DependencyResolution, 'consumer' | 'consumerSolution' | 'dependency'>;
  solutionsNamed: (name: string) => ParsedSolution[];
}

export const dependencyKey = (value: string | undefined) => (value ?? '').trim().replace(/^\{|\}$/g, '').toLowerCase();
export const solutionNameOf = (value: string | undefined) => (value ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim();
const solutionVersionOf = (value: string | undefined) => value?.match(/\(([\d.]+)\)\s*$/)?.[1];

const UNMANAGED_OWNERS = new Set(['active', 'default']);
const PLATFORM_OWNERS = /^(system|basic)$/i;
const MICROSOFT_OWNERS = /^(ms[a-z0-9]*_|msdyn|mscrm|msft|microsoft|powervirtualagents|basecustomcontrols|dataflowsolution|environmentvariables|connectionreference|appcommon|customcontrols)/i;
const MICROSOFT_COMPONENT = /^(msdyn|msdynce|mscrm|msft|mspp|msfp|adx)_/i;
const ITEMISED_TYPES = new Set([
  'table', 'column', 'relationship', 'global option set', 'form', 'view', 'process', 'app', 'web resource',
  'environment variable', 'connection reference', 'plugin assembly', 'plugin step', 'security role',
  'field security profile', 'email template', 'report', 'offline profile', 'custom api',
]);

interface ProviderIndex {
  ids: Set<string>;
  shellIds: Set<string>;
  keys: Set<string>;
  shellTables: Set<string>;
  inventory?: Map<string, 'full' | 'shell'>;
  allSubcomponentTableIds: Set<string>;
  allSubcomponentTableNames: Set<string>;
}

// Dataverse reports system forms as type 60 in solution membership but some APIs use the legacy form type 24.
const inventoryType = (type: number) => (type === 24 ? 60 : type);

function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function describeRequired(dependency: MissingDependency): string {
  const name = /^[0-9a-f-]{36}$/i.test(dependencyKey(dependency.requiredName)) && dependency.requiredDisplayName
    ? dependency.requiredDisplayName : dependency.requiredName;
  const qualified = dependency.requiredParent
    ? dependencyKey(name).startsWith(`${dependencyKey(dependency.requiredParent)}.`) ? name : `${dependency.requiredParent}.${name}`
    : dependency.requiredParentDisplayName ? `${name} (${dependency.requiredParentDisplayName})` : name;
  const label = dependency.requiredDisplayName && dependencyKey(dependency.requiredDisplayName) !== dependencyKey(name)
    && dependencyKey(dependency.requiredDisplayName) !== dependencyKey(qualified) ? ` "${dependency.requiredDisplayName}"` : '';
  return `${dependency.requiredType}: ${qualified}${label}`;
}

export function requiredComponentIdentity(dependency: MissingDependency): { table: string; column: string; schemaName: string; id: string } {
  const isGuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dependencyKey(value));
  const parts = dependency.requiredType === 'Column' ? dependency.requiredName.split('.') : [dependency.requiredName];
  const itemName = parts[parts.length - 1];
  const displayNameOnly = !dependency.requiredSchemaName && dependency.requiredDisplayName
    && dependencyKey(dependency.requiredName) === dependencyKey(dependency.requiredDisplayName);
  const named = !isGuid(itemName) && !displayNameOnly ? itemName : '';
  let table = dependency.requiredType === 'Table' ? named : dependency.requiredParent || (parts.length > 1 ? parts.slice(0, -1).join('.') : '');
  if (!table && dependency.requiredParentId) table = `Unknown (table ID: ${dependency.requiredParentId})`;
  if (dependency.requiredParentDisplayName && dependency.requiredParentDisplayName !== table) {
    table = `${table || 'Unknown logical name'} "${dependency.requiredParentDisplayName}"`;
  }
  const schemaTypes = ['Table', 'Column', 'Relationship', 'Global Option Set', 'Web Resource', 'Environment Variable', 'Connection Reference', 'Custom API'];
  return {
    table,
    column: dependency.requiredType === 'Column' ? named : '',
    schemaName: dependency.requiredSchemaName || (schemaTypes.includes(dependency.requiredType) ? named : ''),
    id: dependency.requiredId || (isGuid(dependency.requiredName) ? dependency.requiredName : ''),
  };
}

export function describeDependencyLocations(dependency: MissingDependency): string {
  const search = dependency.environmentSolutions;
  if (!search) return 'Not searched';
  if (search.status === 'unavailable') return 'Unavailable — see Diagnostics';
  if (search.status === 'unsupported') return 'Not searchable: component ID/type unavailable';
  if (!search.solutions.length) return search.status === 'partial'
    ? 'No direct membership found; parent-table search incomplete — see Diagnostics'
    : 'No matching solution membership found (current permissions)';
  const locations = search.solutions.map((solution) => {
    const name = solution.displayName && solution.displayName !== solution.uniqueName
      ? `${solution.displayName} (${solution.uniqueName})` : solution.uniqueName;
    const managed = solution.isManaged === undefined ? 'management unknown' : solution.isManaged ? 'managed' : 'unmanaged';
    const shell = solution.tableShellOnly ? '; table shell only' : '';
    const viaName = solution.viaTableName || (!dependency.requiredParentId || dependencyKey(solution.viaTableId) === dependencyKey(dependency.requiredParentId)
      ? dependency.requiredParent : undefined);
    const viaTable = solution.viaTableId ? `; via table ${viaName || solution.viaTableId} (includes all subcomponents)` : '';
    const systemContainer = /^(active|default)$/i.test(solution.uniqueName) ? '; source container only, not an installation package' : '';
    return `${name}${solution.version ? ` v${solution.version}` : ''} [${managed}${shell}${viaTable}${systemContainer}]`;
  }).join('; ');
  return search.status === 'partial' ? `${locations}; parent-table search incomplete — see Diagnostics` : locations;
}

type EnvironmentSolution = NonNullable<MissingDependency['environmentSolutions']>['solutions'][number];

export const isSourceContainer = (uniqueName: string) => UNMANAGED_OWNERS.has(dependencyKey(uniqueName));

/** Installable source-environment solutions that contain the full component (excludes Active/Default and table shells). */
export function environmentProviders(dependency: MissingDependency): EnvironmentSolution[] {
  const search = dependency.environmentSolutions;
  if (search?.status !== 'complete' && search?.status !== 'partial') return [];
  return search.solutions.filter((solution) => !isSourceContainer(solution.uniqueName) && !solution.tableShellOnly);
}

export function describeEnvironmentSolution(solution: EnvironmentSolution, options: { includeManagement?: boolean } = {}): string {
  const name = solution.displayName && solution.displayName !== solution.uniqueName
    ? `${solution.displayName} (${solution.uniqueName})` : solution.uniqueName;
  const managed = options.includeManagement === false || solution.isManaged === undefined ? '' : solution.isManaged ? ', managed' : ', unmanaged';
  return `${name}${solution.version ? ` v${solution.version}` : ''}${managed}`;
}

function environmentGuidance(dependency: MissingDependency): string {
  const search = dependency.environmentSolutions;
  if (!search) return '';
  if (search.status === 'unavailable') return ' The source-environment solution search failed; see Diagnostics and regenerate.';
  if (search.status === 'unsupported') return ' The source-environment solution search could not run because the component ID or type was not supplied.';
  const providers = environmentProviders(dependency);
  if (providers.length) {
    const incomplete = search.status === 'partial' ? ' The parent-table search was incomplete, so other providers may not be listed.' : '';
    return ` Found in unselected source-environment solution${providers.length > 1 ? 's' : ''} ${providers.map((provider) => describeEnvironmentSolution(provider)).join('; ')}. Select/export ${providers.length > 1 ? 'one of them' : 'it'} and regenerate, or install it in the target environment first.${incomplete}`;
  }
  if (search.status === 'partial') return ' Direct source-environment membership was checked, but the parent-table search was incomplete; see Diagnostics and regenerate.';
  const shells = search.solutions.filter((solution) => !isSourceContainer(solution.uniqueName) && solution.tableShellOnly);
  if (shells.length) {
    return ` Only table shells were found (${shells.map((shell) => describeEnvironmentSolution(shell)).join('; ')}); no source-environment solution contains the full component. Add it to a solution with its subcomponents, export, and include that solution.`;
  }
  if (!search.solutions.length) {
    return ' No matching source-environment solution membership was visible under the current permissions. Verify the component and its solution membership.';
  }
  return ' No source-environment solution visible to the current user contains it (it exists only in the Active/Default layer). Add it to a solution, export, and include that solution.';
}

export function describeDependent(dependency: MissingDependency): string {
  const name = /^[0-9a-f-]{36}$/i.test(dependencyKey(dependency.dependentName)) && dependency.dependentDisplayName
    ? dependency.dependentDisplayName : dependency.dependentName;
  return `${dependency.dependentType}: ${name}`;
}

function buildIndex(solution: ParsedSolution): ProviderIndex {
  const index: ProviderIndex = {
    ids: new Set(), shellIds: new Set(),
    keys: new Set(), shellTables: new Set(), allSubcomponentTableIds: new Set(), allSubcomponentTableNames: new Set(),
  };
  if (solution.componentInventory) {
    const inventory = new Map<string, 'full' | 'shell'>();
    solution.componentInventory.forEach((component) => {
      const objectId = dependencyKey(component.objectId);
      const kind = component.componentType === 1 && component.rootComponentBehavior === 2 ? 'shell' : 'full';
      [`#${inventoryType(component.componentType)}`, dependencyKey(dependencyComponentType(component.componentType))].forEach((type) => {
        const key = `${type}|${objectId}`;
        if (inventory.get(key) !== 'full') inventory.set(key, kind);
      });
      if (component.componentType === 1 && component.rootComponentBehavior === 0) index.allSubcomponentTableIds.add(objectId);
    });
    index.inventory = inventory;
  }
  const id = (value: string | undefined) => { if (value) index.ids.add(dependencyKey(value)); };
  const add = (type: string, name: string | undefined, parent = '') => {
    if (!name) return;
    index.keys.add(`${dependencyKey(type)}|${dependencyKey(parent)}|${dependencyKey(name)}`);
    index.keys.add(`*|${dependencyKey(parent)}|${dependencyKey(name)}`);
  };
  solution.ownedComponentIds?.forEach(id);
  solution.manifestComponents?.forEach((component) => {
    id(component.objectId);
    add(component.componentTypeName, component.name, component.entityLogicalName);
    if (component.componentType === 1 && component.rootComponentBehavior === 2) {
      index.shellTables.add(dependencyKey(component.name));
      if (component.objectId) index.shellIds.add(dependencyKey(component.objectId));
    }
  });
  solution.solutionComponents?.forEach((component) => {
    id(component.objectId);
    add(component.componentTypeName, component.name, component.entityLogicalName);
  });
  solution.manifestComponents?.forEach((component) => {
    if (component.componentType === 1 && component.rootComponentBehavior === 0) index.allSubcomponentTableNames.add(dependencyKey(component.name));
  });
  solution.entities.forEach((entity) => {
    const includesAll = (entity.metadataId && index.allSubcomponentTableIds.has(dependencyKey(entity.metadataId)))
      || index.allSubcomponentTableNames.has(dependencyKey(entity.logicalName));
    if (includesAll) {
      index.allSubcomponentTableNames.add(dependencyKey(entity.logicalName));
      // Include-all tables have no separate solutioncomponent rows for their columns and relationships.
      if (index.inventory) {
        entity.attributes.forEach((attribute) => {
          if (attribute.metadataId) index.inventory?.set(`#2|${dependencyKey(attribute.metadataId)}`, 'full');
        });
        entity.relationships.forEach((relationship) => {
          if (relationship.metadataId) index.inventory?.set(`#10|${dependencyKey(relationship.metadataId)}`, 'full');
        });
      }
    }
    add('Table', entity.logicalName);
    add('Table', entity.name);
    entity.attributes.forEach((attribute) => { id(attribute.metadataId); add('Column', attribute.name, entity.logicalName); });
    entity.relationships.forEach((relationship) => add('Relationship', relationship.name));
  });
  const fullTables = new Set(solution.entities.map((entity) => dependencyKey(entity.logicalName))
    .filter((name) => !(solution.manifestComponents ?? []).some((component) => component.componentType === 1
      && dependencyKey(component.name) === name && component.rootComponentBehavior === 2)));
  fullTables.forEach((table) => index.shellTables.delete(table));
  solution.optionSets.forEach((choice) => { id(choice.metadataId); add('Global Option Set', choice.name); });
  solution.forms.forEach((form) => [form.name, form.displayName].forEach((name) => add('Form', name, form.entityLogicalName)));
  solution.views.forEach((view) => [view.name, view.displayName].forEach((name) => add('View', name, view.entityLogicalName)));
  solution.processes.forEach((process) => [process.name, process.uniqueName, process.displayName].forEach((name) => add('Process', name)));
  solution.apps.forEach((app) => [app.name, app.uniqueName, app.displayName].forEach((name) => add('App', name)));
  solution.webResources.forEach((resource) => [resource.name, resource.schemaName].forEach((name) => add('Web Resource', name)));
  solution.environmentVariables.forEach((variable) => [variable.name, variable.schemaName].forEach((name) => add('Environment Variable', name)));
  solution.connectionReferences.forEach((reference) => [reference.name, reference.displayName].forEach((name) => add('Connection Reference', name)));
  solution.pluginAssemblies.forEach((assembly) => {
    [assembly.name, assembly.assemblyName].forEach((name) => add('Plugin Assembly', name));
    assembly.steps.forEach((step) => add('Plugin Step', step.name));
  });
  const named: Array<[string, Array<{ name: string; displayName?: string }>]> = [
    ['Security Role', solution.securityRoles], ['Field Security Profile', solution.fieldSecurityProfiles],
    ['Email Template', solution.emailTemplates], ['Report', solution.reports], ['Form', solution.dashboards],
    ['Offline Profile', solution.offlineProfiles], ['Custom API', solution.customApis], ['Copilot', solution.agents],
    ['AI Model', solution.aiModels], ['Desktop Flow', solution.desktopFlows], ['Dataflow', solution.dataflows],
  ];
  named.forEach(([type, items]) => items.forEach((item) => [item.name, item.displayName].forEach((name) => add(type, name))));
  return index;
}

export function analyzeDependencies(solutions: ParsedSolution[]): DependencyAnalysis {
  const identities = new Map(solutions.map((solution) => [
    `${dependencyKey(solution.metadata.uniqueName)}|${solution.metadata.version}|${solution.metadata.isManaged}`, solution,
  ]));
  const selected = [...identities.values()].sort((left, right) => left.metadata.uniqueName.localeCompare(right.metadata.uniqueName));
  const indexes = new Map(selected.map((solution) => [solution, buildIndex(solution)]));
  const customPrefixes = new Set(selected.flatMap((solution) => [solution.metadata.publisherPrefix, solution.metadata.solutionPrefix])
    .filter((prefix): prefix is string => Boolean(prefix)).map(dependencyKey));
  const notes = new Set<string>();
  const subcomponentLabels = new Map<string, Pick<MissingDependency, 'requiredName' | 'requiredParent' | 'requiredParentDisplayName' | 'requiredSchemaName' | 'requiredDisplayName'>>();
  selected.forEach((solution) => solution.entities.forEach((entity) => {
    const parentDisplayName = entity.displayName && entity.displayName !== entity.logicalName ? entity.displayName : undefined;
    entity.attributes.forEach((attribute) => {
      if (!attribute.metadataId || subcomponentLabels.has(`2|${dependencyKey(attribute.metadataId)}`)) return;
      subcomponentLabels.set(`2|${dependencyKey(attribute.metadataId)}`, {
        requiredName: attribute.name, requiredParent: entity.logicalName, requiredSchemaName: attribute.name,
        ...(parentDisplayName ? { requiredParentDisplayName: parentDisplayName } : {}),
        ...(attribute.displayName && attribute.displayName !== attribute.name ? { requiredDisplayName: attribute.displayName } : {}),
      });
    });
    entity.relationships.forEach((relationship) => {
      if (!relationship.metadataId || subcomponentLabels.has(`10|${dependencyKey(relationship.metadataId)}`)) return;
      subcomponentLabels.set(`10|${dependencyKey(relationship.metadataId)}`, {
        requiredName: relationship.name, requiredSchemaName: relationship.name,
        requiredParent: relationship.referencingEntity || entity.logicalName,
      });
    });
  }));
  const isGuidName = (value: string | undefined) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dependencyKey(value));
  /** Labels GUID-only column/relationship prerequisites from the selected solutions' collected table metadata. */
  const enrich = (dependency: MissingDependency): MissingDependency => {
    if (!dependency.requiredId || !isGuidName(dependency.requiredName)
      || (dependency.requiredComponentType !== 2 && dependency.requiredComponentType !== 10)) return dependency;
    const label = subcomponentLabels.get(`${dependency.requiredComponentType}|${dependencyKey(dependency.requiredId)}`);
    if (!label) return dependency;
    return { ...dependency, ...label, ...(dependency.requiredParent ? { requiredParent: dependency.requiredParent } : {}) };
  };
  const solutionsNamed = (name: string) => {
    const unique = selected.filter((candidate) => dependencyKey(candidate.metadata.uniqueName) === dependencyKey(name));
    if (unique.length) return unique;
    const friendly = selected.filter((candidate) => dependencyKey(candidate.metadata.displayName) === dependencyKey(name));
    if (friendly.length === 1) notes.add(`Solution reference ${name} matched the display name of ${friendly[0].metadata.uniqueName}.`);
    return friendly.length === 1 ? friendly : [];
  };

  const indexFor = (solution: ParsedSolution) => indexes.get(solution) ?? buildIndex(solution);
  const match = (solution: ParsedSolution, dependency: MissingDependency): 'full' | 'shell' | undefined => {
    const index = indexFor(solution);
    if (index.inventory && dependency.requiredId) {
      const type = dependency.requiredComponentType === undefined ? dependencyKey(dependency.requiredType) : `#${inventoryType(dependency.requiredComponentType)}`;
      const membership = index.inventory.get(`${type}|${dependencyKey(dependency.requiredId)}`);
      if (membership) return membership;
      if (isTableSubcomponent(dependency) && (
        (dependency.requiredParentId && index.allSubcomponentTableIds.has(dependencyKey(dependency.requiredParentId)))
        || [dependency.requiredParent, ...(dependency.requiredRelatedTables ?? [])]
          .some((table) => !!table && index.allSubcomponentTableNames.has(dependencyKey(table))))) return 'full';
      return undefined;
    }
    const matchedIds = [dependency.requiredId, ...(dependency.requiredKeys ?? [])]
      .filter((value): value is string => !!value && index.ids.has(dependencyKey(value)));
    if (matchedIds.length) return matchedIds.some((value) => !index.shellIds.has(dependencyKey(value))) ? 'full' : 'shell';
    const type = dependencyKey(dependency.requiredType);
    const parents = dependency.requiredParent ? [dependencyKey(dependency.requiredParent)]
      : dependency.requiredParentDisplayName ? selected.flatMap((candidate) => candidate.entities)
        .filter((entity) => dependencyKey(entity.displayName) === dependencyKey(dependency.requiredParentDisplayName))
        .map((entity) => dependencyKey(entity.logicalName)) : [''];
    const names = [dependency.requiredName, ...(dependency.requiredKeys ?? []), dependency.requiredDisplayName].map(dependencyKey).filter(Boolean);
    const keys = ITEMISED_TYPES.has(type) ? [type] : [type, '*'];
    const found = parents.some((parent) => names.some((name) => keys.some((candidate) => index.keys.has(`${candidate}|${parent}|${name}`))));
    if (!found) return undefined;
    return type === 'table' && names.some((name) => index.shellTables.has(name)) ? 'shell' : 'full';
  };

  const hasCustomPrefix = (name: string) => name.includes('_') && customPrefixes.has(name.split('_')[0]);
  const standardTable = (name: string) => /^[a-z][a-z0-9]*$/i.test(name);
  const isStandard = (dependency: MissingDependency) => {
    const name = dependencyKey(dependency.requiredName);
    const parent = dependencyKey(dependency.requiredParent);
    if (hasCustomPrefix(name) || hasCustomPrefix(parent)) return false;
    if (dependency.requiredType === 'Table') return standardTable(name);
    if (dependency.requiredType === 'Column') {
      const column = name.startsWith(`${parent}.`) ? name.slice(parent.length + 1) : name;
      return standardTable(parent) && /^[a-z][a-z0-9_]*$/i.test(column) && (!column.includes('_') || /^address\d_/.test(column));
    }
    if (dependency.requiredType === 'Global Option Set') return standardTable(name);
    return false;
  };
  const isMicrosoftComponent = (dependency: MissingDependency) =>
    MICROSOFT_COMPONENT.test(dependencyKey(dependency.requiredName)) || MICROSOFT_COMPONENT.test(dependencyKey(dependency.requiredParent));

  const classifyLocal: DependencyAnalysis['classify'] = (consumer, dependency) => {
    const ownerName = solutionNameOf(dependency.requiredSolution);
    const ownerKey = dependencyKey(ownerName);
    const unmanagedOwner = !ownerKey || UNMANAGED_OWNERS.has(ownerKey);
    const owner = dependency.requiredPackages?.length
      ? dependency.requiredPackages.map((item) => `${item.appName}${item.version ? ` ${item.version}` : ''}`).join(', ')
      : dependency.requiredSolution;
    const consumerName = dependency.solutionUniqueName ?? consumer.metadata.uniqueName;
    if (!unmanagedOwner && ownerKey === dependencyKey(consumerName)) {
      return { status: 'included', providers: [], owner, reason: 'The manifest names this solution as the owner.' };
    }
    const selfMatch = match(consumer, dependency);
    if (selfMatch === 'full') return { status: 'included', providers: [], owner, reason: "Defined in this solution's source data." };
    const others = selected.filter((candidate) => candidate !== consumer
      && dependencyKey(candidate.metadata.uniqueName) !== dependencyKey(consumerName));
    const packageNames = new Set((dependency.requiredPackages ?? []).map((item) => dependencyKey(item.appName)));
    const named = unmanagedOwner ? [] : others.filter((candidate) => solutionsNamed(ownerName).includes(candidate)
      || packageNames.has(dependencyKey(candidate.metadata.uniqueName)));
    if (named.length) {
      const exported = solutionVersionOf(dependency.requiredSolution);
      named.forEach((provider) => {
        if (exported && /^\d+(\.\d+)*$/.test(provider.metadata.version) && compareVersions(provider.metadata.version, exported) < 0) {
          notes.add(`${consumerName} was exported against ${provider.metadata.uniqueName} ${exported}; the selected ZIP is ${provider.metadata.version}. Verify compatibility.`);
        }
      });
      const verified = named.some((provider) => match(provider, dependency));
      if (!verified && ITEMISED_TYPES.has(dependencyKey(dependency.requiredType))) {
        notes.add(`${describeRequired(dependency)} (needed by ${consumerName}) is owned by selected solution ${named.map((provider) => provider.metadata.uniqueName).join(', ')}, but was not found in that ZIP. Verify the selected version contains it.`);
      }
      return { status: 'selected', providers: named, owner, reason: verified
        ? 'Owner declared in the manifest and found in its selected ZIP.'
        : 'Owner declared in the manifest is selected; the component was not itemised in its ZIP, so the owner declaration is used (see Verification Notes).' };
    }
    const found = others.filter((candidate) => match(candidate, dependency));
    const full = found.filter((candidate) => match(candidate, dependency) === 'full');
    if (found.length) {
      const providers = full.length ? full : found;
      return { status: 'selected', providers, owner, reason: providers.length > 1
        ? 'Found in several selected solutions; install after all of them.' : 'Found in a selected solution.' };
    }
    if (selfMatch === 'shell') return { status: 'included', providers: [], owner, reason: 'Included in this solution as a table shell.' };
    if (dependency.requiredPackages?.length) {
      return { status: 'environment', providers: [], owner, reason: `Delivered by managed application ${owner}. Install or verify it in the target environment before importing.` };
    }
    if (!unmanagedOwner) {
      if (PLATFORM_OWNERS.test(ownerName)) return { status: 'platform', providers: [], owner, reason: 'Standard Dataverse component owned by the platform.' };
      if (MICROSOFT_OWNERS.test(ownerName) || isMicrosoftComponent(dependency)) {
        return { status: 'environment', providers: [], owner, reason: `Supplied by Microsoft managed solution ${dependency.requiredSolution}. Verify it is installed in the target environment.` };
      }
      return { status: 'missing', providers: [], owner, reason: `Owned by managed solution ${dependency.requiredSolution}, which is not among the selected ZIPs. Install it in the target environment first, or add its ZIP and regenerate.` };
    }
    if (isStandard(dependency)) {
      return { status: 'platform', providers: [], owner, reason: ownerKey
        ? 'Standard Dataverse component (customised unmanaged in the source environment; those customisations are not carried by this solution).'
        : 'Standard Dataverse component present in every environment.' };
    }
    if (isMicrosoftComponent(dependency)) {
      return { status: 'environment', providers: [], owner, reason: 'Microsoft first-party component. Verify the owning Dynamics 365/Power Platform application is installed in the target environment.' };
    }
    if (ownerKey && ['Form', 'View', 'Chart'].includes(dependency.requiredType)
      && (standardTable(dependencyKey(dependency.requiredParent)) || (!dependency.requiredParent && !!dependency.requiredParentDisplayName))) {
      return { status: 'environment', providers: [], owner, reason: 'Unmanaged form/view on a standard table in the source environment. Verify it exists in the target environment, or add it to a solution.' };
    }
    return { status: 'missing', providers: [], owner, reason: ownerKey
      ? 'Unmanaged component in the source environment ("Active" layer) that is not in any selected ZIP. Add it to a solution, export, and include that ZIP.'
      : 'Not found in any selected solution and not recognised as a standard component. Add the solution that contains it.' };
  };

  const classify: DependencyAnalysis['classify'] = (consumer, original) => {
    const dependency = enrich(original);
    const result = classifyLocal(consumer, dependency);
    if (result.status !== 'missing') return result;
    const consumerName = dependency.solutionUniqueName ?? consumer.metadata.uniqueName;
    const providers = environmentProviders(dependency);
    if (providers.some((provider) => dependencyKey(provider.uniqueName) === dependencyKey(consumerName))) {
      return { status: 'included', providers: [], owner: result.owner,
        reason: 'Found in the declaring solution by source-environment solution membership.' };
    }
    const selectedProviders = selected.filter((candidate) => candidate !== consumer
      && dependencyKey(candidate.metadata.uniqueName) !== dependencyKey(consumerName)
      && providers.some((provider) => dependencyKey(provider.uniqueName) === dependencyKey(candidate.metadata.uniqueName)));
    if (selectedProviders.length) {
      return { status: 'selected', providers: selectedProviders, owner: result.owner,
        reason: 'Found in the selected solution by source-environment solution membership.' };
    }
    if (dependency.environmentSolutions?.status === 'complete' && providers.length
      && providers.every((provider) => MICROSOFT_OWNERS.test(provider.uniqueName) || PLATFORM_OWNERS.test(provider.uniqueName))) {
      return { status: 'environment', providers: [], owner: result.owner ?? providers.map((provider) => provider.uniqueName).join(', '),
        reason: `Supplied by Microsoft solution ${providers.map((provider) => describeEnvironmentSolution(provider)).join('; ')} in the source environment. Verify it is installed in the target environment.` };
    }
    return { ...result, reason: `${result.reason}${environmentGuidance(dependency)}` };
  };

  const resolutions = selected.flatMap((solution) => collectMissingDependencies(solution).map(enrich).map((dependency) => ({
    consumer: dependency.solutionUniqueName ?? solution.metadata.uniqueName,
    consumerSolution: solution,
    dependency,
    ...classify(solution, dependency),
  })));
  return { solutions: selected, resolutions, get notes() { return [...notes].sort(); }, classify, solutionsNamed };
}

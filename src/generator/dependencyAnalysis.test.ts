import { describe, expect, it } from 'vitest';
import { AttributeType, WebResourceType, type MissingDependency, type ParsedSolution } from '../types/solution';
import { analyzeDependencies, describeDependencyLocations, describeRequired, requiredComponentIdentity } from './dependencyAnalysis';
import { generateDependencyReportMarkdown, generateInstallationMarkdown } from './localDocumentation';

function solution(uniqueName: string, version = '1.0.0'): ParsedSolution {
  return {
    metadata: {
      uniqueName, displayName: uniqueName, version, publisherName: 'Contoso', isManaged: false,
    },
    entities: [], optionSets: [], forms: [], views: [], processes: [], apps: [], webResources: [],
    securityRoles: [], fieldSecurityProfiles: [], connectionReferences: [], environmentVariables: [],
    emailTemplates: [], reports: [], dashboards: [], pluginAssemblies: [], warnings: [],
    agents: [], aiModels: [], desktopFlows: [], dataflows: [], customApis: [], offlineProfiles: [],
    missingDependencies: [],
  };
}

function dependency(overrides: Partial<MissingDependency>): MissingDependency {
  return {
    dependentName: 'new_widget', dependentType: 'Form', requiredName: 'new_component',
    requiredType: 'Web Resource', tableLogicalNames: [], solutionUniqueName: 'consumer',
    ...overrides,
  };
}

describe('dependency classification', () => {
  it('lists missing component types and unverified source solutions in both reports', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [
      dependency({
        requiredName: 'Contact | Main', requiredType: 'Form', requiredParent: 'new_case',
        requiredSolution: 'Active',
        environmentSolutions: { status: 'partial', solutions: [
          { solutionId: 'provider', uniqueName: 'provider', displayName: 'Provider' },
          { solutionId: 'shell', uniqueName: 'shell', tableShellOnly: true },
          { solutionId: 'active', uniqueName: 'Active' },
        ] },
      }),
      dependency({ requiredName: 'Custom View', requiredType: 'View', requiredParent: 'new_case' }),
      dependency({ requiredName: 'account', requiredType: 'Table' }),
    ];
    for (const report of [generateInstallationMarkdown([consumer]), generateDependencyReportMarkdown(consumer)]) {
      expect(report).toContain('| Solution | Missing Dependency | Dependency Type | Dependency Solution |');
      expect(report).toContain('| consumer | new_case.Contact \\| Main | Form | Declared owner: Active (source layer, not an installation package); Source candidates: Provider (provider) (search incomplete) |');
      expect(report).toContain('| consumer | new_case.Custom View | View | Source search: Not searched |');
      expect(report).not.toContain('| consumer | account | Table |');
    }
  });

  it('deduplicates the same solution identity and resolves component IDs from selected ZIPs', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({ requiredId: '{component-id}' })];
    const provider = solution('provider');
    provider.ownedComponentIds = ['component-id'];

    const analysis = analyzeDependencies([consumer, { ...consumer }, provider]);
    expect(analysis.solutions).toHaveLength(2);
    expect(analysis.resolutions[0]).toMatchObject({
      status: 'selected', providers: [provider], reason: 'Found in a selected solution.',
    });
  });

  it('matches connected Dataverse component IDs across mapped, unmapped, column, and choice inventories', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [
      dependency({ requiredId: 'mapped-id' }),
      dependency({ requiredId: 'unmapped-id', requiredType: 'Component 999' }),
      dependency({ requiredId: 'column-id', requiredType: 'Column' }),
      dependency({ requiredId: 'choice-id', requiredType: 'Global Option Set' }),
    ];
    const provider = solution('provider');
    provider.solutionComponents = [{
      componentType: 61, componentTypeName: 'Web Resource', objectId: 'mapped-id', name: 'new_script.js', properties: [],
    }];
    provider.unmappedComponents = [{ componentType: 999, objectId: 'unmapped-id' }];
    provider.ownedComponentIds = ['unmapped-id'];
    provider.entities = [{
      name: 'new_table', logicalName: 'new_table', isCustom: true, relationships: [],
      attributes: [{ name: 'new_column', type: AttributeType.String, required: false, isCustom: true, metadataId: 'column-id' }],
    }];
    provider.optionSets = [{
      name: 'new_choice', isGlobal: true, metadataId: 'choice-id', options: [],
    }];

    expect(analyzeDependencies([consumer, provider]).resolutions.map(({ status }) => status))
      .toEqual(['selected', 'selected', 'selected', 'selected']);
  });

  it('distinguishes components included in the consumer, standard platform, Microsoft, application, and missing', () => {
    const consumer = solution('consumer');
    consumer.ownedComponentIds = ['included-id'];
    const analysis = analyzeDependencies([consumer]);
    const classify = (value: Partial<MissingDependency>) => analysis.classify(consumer, dependency(value));

    expect(classify({ requiredId: 'included-id' }).status).toBe('included');
    expect(classify({ requiredType: 'Table', requiredName: 'account' }).status).toBe('platform');
    expect(classify({ requiredType: 'Table', requiredName: 'msdyn_workorder' }).status).toBe('environment');
    expect(classify({
      requiredType: 'Custom Control', requiredName: 'contoso_control',
      requiredPackages: [{ appName: 'Contoso App', version: '2.0' }],
    })).toMatchObject({ status: 'environment', owner: 'Contoso App 2.0' });
    expect(classify({ requiredType: 'Web Resource', requiredName: 'new_missing.js' }).status).toBe('missing');
  });

  it('does not let a same-named component of another type satisfy an itemised dependency', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({ requiredName: 'new_shared', requiredType: 'Table' })];
    const provider = solution('provider');
    provider.webResources = [{
      name: 'new_shared', schemaName: 'new_shared', displayName: 'Shared', resourceType: WebResourceType.JavaScript,
    }];

    expect(analyzeDependencies([consumer, provider]).resolutions[0].status).toBe('missing');
  });

  it('places selected prerequisites before consumers and blocks missing prerequisites', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({ requiredId: 'provider-component' })];
    const provider = solution('provider');
    provider.manifestComponents = [{
      componentType: 61, componentTypeName: 'Web Resource', objectId: 'provider-component', name: 'new_component',
    }];
    const guide = generateInstallationMarkdown([consumer, provider]);
    const order = guide.slice(guide.indexOf('## Installation Order'), guide.indexOf('## Dependencies Provided'));
    expect(order.indexOf('| 1 | provider |')).toBeLessThan(order.indexOf('| 2 | consumer |'));
    expect(order).toContain('| 2 | consumer | 1.0.0 | provider (step 1) | Ready |');
    expect(guide).toContain('## Table of Contents');
    expect(guide).toContain('- [Installation Order](#installation-order)');
    expect(guide).toContain('- [Dependencies Provided by Selected Solutions](#dependencies-provided-by-selected-solutions)');
    expect(guide).not.toContain('- [Blocked Solutions]');
    expect(guide).toContain('[Back to Top](#table-of-contents)');
    const resolved = guide.slice(guide.indexOf('## Dependencies Provided'), guide.indexOf('## How Dependencies'));
    expect(resolved).toContain('1 of 1 solution-to-solution dependencies are resolved by the [Installation Order](#installation-order)');
    expect(resolved).toContain('| ✅ Resolved by installation order: provider (step 1) is installed before consumer (step 2). | consumer | Step 2 | provider | Step 1 |');

    const blocked = generateInstallationMarkdown([{
      ...consumer,
      missingDependencies: [dependency({ requiredName: 'new_external.js' })],
    }]);
    expect(blocked).toContain('## Blocked Solutions');
    expect(blocked).toContain('No solution can be installed until the issues below are resolved.');
    expect(blocked).toContain('new_external.js');
  });

  it('blocks incompatible solution versions and reports only actual cycle members as circular', () => {
    const consumer = solution('consumer');
    consumer.metadata.dependencies = [{ solutionName: 'provider', version: '2.0.0', versionSource: 'minimum' }];
    const provider = solution('provider', '1.0.0');
    const versionGuide = generateInstallationMarkdown([consumer, provider]);
    expect(versionGuide).toContain('Requires provider 2.0.0 or later; the selected solution is 1.0.0.');
    const versionOrder = versionGuide.slice(versionGuide.indexOf('## Installation Order'), versionGuide.indexOf('## Blocked Solutions'));
    expect(versionOrder).toContain('| 1 | provider |');
    expect(versionOrder).not.toContain('| consumer |');

    const first = solution('first');
    const second = solution('second');
    const downstream = solution('downstream');
    first.metadata.dependencies = [{ solutionName: 'second' }];
    second.metadata.dependencies = [{ solutionName: 'first' }];
    downstream.metadata.dependencies = [{ solutionName: 'second' }];
    const cycleGuide = generateInstallationMarkdown([first, second, downstream]);
    const blocked = cycleGuide.slice(cycleGuide.indexOf('## Blocked Solutions'), cycleGuide.indexOf('## Missing Dependencies and Import Blockers'));
    expect(blocked).toContain('Circular dependency: requires second');
    expect(blocked).toContain('Waits for blocked prerequisite second.');
    expect(blocked).not.toContain('downstream | Circular dependency');
  });

  it('marks selected-solution dependencies as blockers when the provider is blocked or circular', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({ requiredId: 'provider-component' })];
    const provider = solution('provider');
    provider.manifestComponents = [{
      componentType: 61, componentTypeName: 'Web Resource', objectId: 'provider-component', name: 'new_component',
    }];
    provider.missingDependencies = [dependency({ requiredName: 'new_external.js', solutionUniqueName: 'provider' })];
    const blockedProvider = generateInstallationMarkdown([consumer, provider]);
    expect(blockedProvider).toContain('- [Blocked Solutions](#blocked-solutions)');
    expect(blockedProvider).toContain('**1 is a blocker**');
    expect(blockedProvider).toContain('| ⛔ Blocker: provider provider is blocked and has no installation step.');
    expect(blockedProvider).toContain('| consumer | Blocked | provider | Blocked |');

    const cyclic = { ...provider, missingDependencies: [dependency({ requiredId: 'consumer-component', requiredName: 'new_consumer', solutionUniqueName: 'provider' })] };
    const cyclicConsumer = { ...consumer, manifestComponents: [{
      componentType: 61, componentTypeName: 'Web Resource', objectId: 'consumer-component', name: 'new_consumer',
    }] };
    const cycleGuide = generateInstallationMarkdown([cyclicConsumer, cyclic]);
    expect(cycleGuide).toContain('- [Circular Dependencies](#circular-dependencies)');
    expect(cycleGuide).toContain('**2 are blockers**');
    expect(cycleGuide).toContain('⛔ Blocker: circular dependency — provider also requires consumer');
    expect(cycleGuide).not.toContain('✅ Resolved by installation order');
  });

  it('does not disclose raw collection errors in the installation guide', () => {
    const failed = solution('consumer');
    failed.missingDependenciesError = 'Raw Dataverse access error';
    const guide = generateInstallationMarkdown([failed]);

    expect(guide).toContain('Dependency information is unavailable or incomplete.');
    expect(guide).not.toContain('Raw Dataverse access error');
  });

  it('identifies missing columns and source solutions without treating discovery as a selected prerequisite', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({
      requiredName: 'new_flag', requiredType: 'Column', requiredParent: 'new_case', requiredParentDisplayName: 'Case',
      requiredSchemaName: 'new_Flag', requiredDisplayName: 'Flag', requiredId: '00000000-0000-0000-0000-000000000001',
      environmentSolutions: { status: 'complete', solutions: [
        { solutionId: 'provider', uniqueName: 'foundation', displayName: 'Foundation', version: '2.0.0.0', isManaged: true },
        { solutionId: 'active', uniqueName: 'Active', isManaged: false },
        { solutionId: 'default', uniqueName: 'Default', isManaged: false },
      ] },
    })];
    expect(analyzeDependencies([consumer]).resolutions[0].status).toBe('missing');
    const guide = generateInstallationMarkdown([consumer]);
    expect(guide).toContain('| Table | Column | Schema / Logical Name | Component ID | Expected Owner | Found in | Action |');
    expect(guide).toContain('| Column: new_case.new_flag "Flag" | new_case "Case" | new_flag | new_Flag | 00000000-0000-0000-0000-000000000001 |');
    expect(guide).toContain('Foundation (foundation) v2.0.0.0 [managed]');
    expect(guide).toContain('Active [unmanaged; source container only, not an installation package]');
    expect(guide).toContain('Default [unmanaged; source container only, not an installation package]');
    expect(guide).toContain('No solution can be installed until the issues below are resolved.');
    expect(guide).toContain('not proof of package contents or target availability');
  });

  it('does not duplicate older qualified column names or call unresolved GUIDs schema names/platform tables', () => {
    const column = dependency({ requiredName: 'new_case.new_flag', requiredType: 'Column', requiredParent: 'new_case' });
    expect(describeRequired(column)).toBe('Column: new_case.new_flag');
    expect(requiredComponentIdentity(column)).toMatchObject({ table: 'new_case', column: 'new_flag', schemaName: 'new_flag' });
    const unresolved = dependency({
      requiredName: '00000000-0000-0000-0000-000000000001', requiredType: 'Table',
      requiredDisplayName: 'Unknown custom table',
    });
    expect(requiredComponentIdentity(unresolved)).toEqual({
      table: '', column: '', schemaName: '', id: unresolved.requiredName,
    });
    expect(analyzeDependencies([solution('consumer')]).classify(solution('consumer'), unresolved).status).toBe('missing');
    expect(analyzeDependencies([solution('consumer')]).classify(solution('consumer'), {
      ...unresolved, requiredType: 'Column', requiredParent: 'account',
    }).status).toBe('missing');
    expect(requiredComponentIdentity(dependency({
      requiredType: 'Table', requiredName: 'Custom table', requiredDisplayName: 'Custom table', requiredId: unresolved.requiredName,
    }))).toEqual({ table: '', column: '', schemaName: '', id: unresolved.requiredName });
  });

  it('keeps offline, unsuccessful, unsupported and complete-empty membership lookups distinct', () => {
    expect(describeDependencyLocations(dependency({}))).toBe('Not searched');
    expect(describeDependencyLocations(dependency({ environmentSolutions: { status: 'unavailable', solutions: [] } })))
      .toBe('Unavailable — see Diagnostics');
    expect(describeDependencyLocations(dependency({ environmentSolutions: { status: 'partial', solutions: [] } })))
      .toContain('parent-table search incomplete');
    expect(describeDependencyLocations(dependency({ environmentSolutions: { status: 'unsupported', solutions: [] } })))
      .toContain('component ID/type unavailable');
    expect(describeDependencyLocations(dependency({ environmentSolutions: { status: 'complete', solutions: [] } })))
      .toContain('No matching solution membership found');
    expect(describeDependencyLocations(dependency({ environmentSolutions: { status: 'complete', solutions: [
      { solutionId: 'shell', uniqueName: 'columns_only', tableShellOnly: true, isManaged: false },
    ] } }))).toBe('columns_only [unmanaged; table shell only]');
    expect(describeDependencyLocations(dependency({ environmentSolutions: { status: 'complete', solutions: [
      { solutionId: 'all', uniqueName: 'all_children', isManaged: false, viaTableId: 'table-id' },
    ] } }))).toBe('all_children [unmanaged; via table table-id (includes all subcomponents)]');
  });

  it.each([2, 3, 10, 14, 24, 26, 59, 60])('honours include-all parent table inventory for child type %s, but never shells or selected-child tables', (type) => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({
      requiredId: 'child-id', requiredComponentType: type, requiredParentId: '{TABLE-ID}',
    })];
    const provider = solution('provider');
    for (const behavior of [0, 1, 2]) {
      provider.componentInventory = [{ componentType: 1, objectId: 'table-id', rootComponentBehavior: behavior }];
      expect(analyzeDependencies([consumer, provider]).resolutions[0].status).toBe(behavior === 0 ? 'selected' : 'missing');
    }
    provider.componentInventory = [{ componentType: 1, objectId: 'other-table-id', rootComponentBehavior: 0 }];
    expect(analyzeDependencies([consumer, provider]).resolutions[0].status).toBe('missing');
  });

  it('audits all prerequisite locations regardless of classification and exposes incomplete/offline coverage', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [
      dependency({ requiredName: 'new_included', requiredId: 'included', environmentSolutions: { status: 'complete', solutions: [
        { solutionId: 'unselected', uniqueName: 'unselected_provider', isManaged: false, viaTableId: 'table-id' },
      ] } }),
      dependency({ requiredName: 'new_unavailable', environmentSolutions: { status: 'unavailable', solutions: [] } }),
      dependency({ requiredName: 'new_unsupported', environmentSolutions: { status: 'unsupported', solutions: [] } }),
      dependency({ requiredName: 'new_offline' }),
      dependency({ requiredType: 'Table', requiredName: 'account', environmentSolutions: { status: 'complete', solutions: [] } }),
    ];
    consumer.ownedComponentIds = ['included'];
    const guide = generateInstallationMarkdown([consumer]);
    const audit = guide.slice(guide.indexOf('## Source Environment Dependency Search'));
    expect(audit).toContain('| Complete | 2 |');
    expect(audit).toContain('| Unavailable or incomplete | 1 |');
    expect(audit).toContain('| Component identity not searchable | 1 |');
    expect(audit).toContain('| Not searched (offline) | 1 |');
    expect(audit).toContain('| Included in this solution | unselected_provider [unmanaged; via table table-id (includes all subcomponents)] |');
    expect(audit).toContain('| Standard platform component | No matching solution membership found');
    expect(guide).toContain('Only selected solutions have their prerequisites checked.');
  });

  it('uses known providers from partial searches without claiming that other providers are absent', () => {
    const consumer = solution('consumer');
    const selectedProvider = solution('ApprovalsEntities');
    consumer.missingDependencies = [
      dependency({ requiredName: 'new_selected', requiredType: 'Relationship', requiredId: 'selected',
        environmentSolutions: { status: 'partial', solutions: [{ solutionId: 'selected', uniqueName: 'ApprovalsEntities' }] } }),
      dependency({ requiredName: 'new_unselected', requiredType: 'Relationship', requiredId: 'unselected',
        environmentSolutions: { status: 'partial', solutions: [{ solutionId: 'other', uniqueName: 'OtherSolution' }] } }),
      dependency({ requiredName: 'new_unknown', requiredType: 'Relationship', requiredId: 'unknown',
        environmentSolutions: { status: 'partial', solutions: [] } }),
    ];
    const resolutions = analyzeDependencies([consumer, selectedProvider]).resolutions;
    const byName = Object.fromEntries(resolutions.map((item) => [item.dependency.requiredName, item]));
    expect(byName.new_selected).toMatchObject({ status: 'selected', providers: [selectedProvider] });
    expect(byName.new_unselected.reason).toContain('other providers may not be listed');
    expect(byName.new_unknown.reason).toContain('parent-table search was incomplete');
    expect(byName.new_unknown.reason).not.toContain('exists only in the Active/Default layer');
    const guide = generateInstallationMarkdown([consumer, selectedProvider]);
    expect(guide).toContain('| Partial (parent-table search incomplete) | 3 |');
    expect(guide).toContain('ApprovalsEntities [management unknown]; parent-table search incomplete');
    expect(guide).toContain('Parent-table search incomplete — see Diagnostics');
  });

  it('recognises source membership in the declaring solution and does not treat partial Microsoft-only results as complete', () => {
    const consumer = solution('consumer');
    consumer.componentInventory = [];
    consumer.missingDependencies = [
      dependency({ requiredName: 'new_local', requiredId: 'local', requiredComponentType: 61,
        environmentSolutions: { status: 'complete', solutions: [{ solutionId: 'self', uniqueName: 'consumer' }] } }),
      dependency({ requiredName: 'new_unknown', requiredId: 'unknown', requiredComponentType: 61,
        environmentSolutions: { status: 'partial', solutions: [{ solutionId: 'microsoft', uniqueName: 'msdynce_Sales' }] } }),
    ];
    const byName = Object.fromEntries(analyzeDependencies([consumer]).resolutions.map((item) => [item.dependency.requiredName, item]));
    expect(byName.new_local).toMatchObject({ status: 'included', reason: 'Found in the declaring solution by source-environment solution membership.' });
    expect(byName.new_unknown).toMatchObject({ status: 'missing' });
    expect(byName.new_unknown.reason).toContain('other providers may not be listed');
  });

  it('does not claim that a complete empty search found the component in Active or Default', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({ requiredName: 'new_absent',
      environmentSolutions: { status: 'complete', solutions: [] } })];
    const resolution = analyzeDependencies([consumer]).resolutions[0];
    expect(resolution.reason).toContain('No matching source-environment solution membership was visible');
    expect(resolution.reason).not.toContain('exists only in the Active/Default layer');
  });

  it('uses source-environment membership to find missing items in selected and unselected solutions', () => {
    const app = solution('ApprovalsApp');
    const entities = solution('ApprovalsEntities');
    const found = (uniqueName: string, extra: Partial<NonNullable<MissingDependency['environmentSolutions']>['solutions'][number]> = {}) => ({
      solutionId: `${uniqueName}-id`, uniqueName, isManaged: false, version: '1.0.0.1', ...extra,
    });
    app.missingDependencies = [
      dependency({ dependentType: 'App', dependentName: 'cams_DigitisingApprovals', requiredType: 'Form', requiredName: 'Digital Approval Task Form',
        requiredParent: 'cams_task', requiredId: 'form-1', requiredComponentType: 60, solutionUniqueName: 'ApprovalsApp',
        environmentSolutions: { status: 'complete', solutions: [found('ApprovalsEntities', { viaTableId: 'task-table-id' })] } }),
      dependency({ dependentType: 'App', dependentName: 'cams_DigitisingApprovals', requiredType: 'View', requiredName: 'All Stakeholder Teams',
        requiredParent: 'cams_team', requiredId: 'view-1', requiredComponentType: 26, solutionUniqueName: 'ApprovalsApp',
        environmentSolutions: { status: 'complete', solutions: [found('Active'), found('ApprovalsLegacy', { displayName: 'Approvals Legacy' })] } }),
      dependency({ dependentType: 'App', dependentName: 'cams_DigitisingApprovals', requiredType: 'View', requiredName: 'Orphan View',
        requiredParent: 'cams_team', requiredId: 'view-2', requiredComponentType: 26, solutionUniqueName: 'ApprovalsApp',
        environmentSolutions: { status: 'complete', solutions: [found('Active')] } }),
      dependency({ dependentType: 'App', dependentName: 'cams_DigitisingApprovals', requiredType: 'Form', requiredName: 'Unknown Form',
        requiredId: 'form-2', requiredComponentType: 60, solutionUniqueName: 'ApprovalsApp',
        environmentSolutions: { status: 'unavailable', solutions: [] } }),
    ];

    const analysis = analyzeDependencies([app, entities]);
    const byName = (name: string) => analysis.resolutions.find((item) => item.dependency.requiredName === name)!;
    expect(byName('Digital Approval Task Form')).toMatchObject({ status: 'selected', providers: [entities] });
    expect(byName('All Stakeholder Teams').status).toBe('missing');
    expect(byName('All Stakeholder Teams').reason).toContain('Found in unselected source-environment solution Approvals Legacy (ApprovalsLegacy) v1.0.0.1, unmanaged.');
    expect(byName('Orphan View').reason).toContain('No source-environment solution visible to the current user contains it');
    expect(byName('Unknown Form').reason).toContain('search failed; see Diagnostics');

    const guide = generateInstallationMarkdown([app, entities]);
    expect(guide).toContain('| 1 | ApprovalsEntities |');
    const found_ = guide.slice(guide.indexOf('## Where Missing Items Were Found'), guide.indexOf('## Dependencies Provided by Selected Solutions'));
    expect(found_).toContain('| Approvals Legacy (ApprovalsLegacy) v1.0.0.1 | Unmanaged | ApprovalsApp | 1 | View: cams_team.All Stakeholder Teams |');
    expect(found_).not.toContain('v1.0.0.1, unmanaged');
    expect(found_).toContain('| Only Active/Default or table-shell membership found | – | ApprovalsApp | 1 | View: cams_team.Orphan View |');
    expect(found_).toContain('| Search unavailable or not searchable — see Diagnostics | – | ApprovalsApp | 1 | Form: Unknown Form |');
    expect(guide).toContain('ApprovalsEntities v1.0.0.1 [unmanaged; via table cams_task (includes all subcomponents)]');
  });

  it('matches subcomponents of a selected include-all-subcomponents table by parent logical name, and forms across types 24/60', () => {
    const app = solution('ApprovalsApp');
    const entities = solution('ApprovalsEntities');
    entities.componentInventory = [
      { componentType: 1, objectId: 'task-table-id', rootComponentBehavior: 0 },
      { componentType: 60, objectId: 'direct-form' },
    ];
    entities.entities = [{ name: 'cams_task', logicalName: 'cams_task', metadataId: '{TASK-TABLE-ID}', isCustom: true, attributes: [], relationships: [] }];
    app.missingDependencies = [
      dependency({ requiredType: 'Form', requiredName: 'Digital Approval Task Form', requiredParent: 'cams_task', requiredId: 'form-1', requiredComponentType: 60, solutionUniqueName: 'ApprovalsApp' }),
      dependency({ requiredType: 'View', requiredName: 'Active Tasks', requiredParent: 'cams_task', requiredId: 'view-1', requiredComponentType: 26, solutionUniqueName: 'ApprovalsApp' }),
      dependency({ requiredType: 'Form', requiredName: 'Information', requiredParent: 'contact', requiredId: 'direct-form', requiredComponentType: 24, solutionUniqueName: 'ApprovalsApp' }),
      dependency({ requiredType: 'View', requiredName: 'Other', requiredParent: 'cams_other', requiredId: 'view-2', requiredComponentType: 26, solutionUniqueName: 'ApprovalsApp' }),
    ];
    const statuses = Object.fromEntries(analyzeDependencies([app, entities]).resolutions.map((item) => [item.dependency.requiredName, item.status]));
    expect(statuses).toEqual({ 'Digital Approval Task Form': 'selected', 'Active Tasks': 'selected', Information: 'selected', Other: 'missing' });
    const guide = generateInstallationMarkdown([app, entities]);
    expect(guide).toContain('| 1 | ApprovalsEntities |');
    expect(guide).toContain('| ApprovalsApp | Missing import dependencies. |');
  });

  it('matches GUID-only columns and relationships of selected include-all tables by metadata ID and labels them', () => {
    const processes = solution('ApprovalsProcesses');
    const entities = solution('ApprovalsEntities');
    entities.componentInventory = [
      { componentType: 1, objectId: 'case-table-id', rootComponentBehavior: 0 },
      { componentType: 1, objectId: 'shell-table-id', rootComponentBehavior: 2 },
    ];
    entities.entities = [
      { name: 'cams_businesscase', logicalName: 'cams_businesscase', displayName: 'Business Case', metadataId: 'case-table-id', isCustom: true,
        attributes: [{ name: 'cams_stage', displayName: 'Stage', metadataId: '7D9ECF29-544E-EF11-A316-6045BDD19B17', type: AttributeType.String, required: false, isCustom: true }],
        relationships: [{ name: 'cams_case_stakeholder', metadataId: '3157fad5-43ae-ee11-a569-6045bdf1b5a0', type: 'OneToMany', referencedEntity: 'cams_businesscase', referencingEntity: 'cams_stakeholder' }] },
      { name: 'team', logicalName: 'team', metadataId: 'shell-table-id', isCustom: false,
        attributes: [{ name: 'cams_flag', metadataId: '11111111-1111-1111-1111-111111111111', type: AttributeType.String, required: false, isCustom: true }], relationships: [] },
    ];
    processes.missingDependencies = [
      dependency({ requiredType: 'Column', requiredName: '7d9ecf29-544e-ef11-a316-6045bdd19b17', requiredId: '7d9ecf29-544e-ef11-a316-6045bdd19b17', requiredComponentType: 2, solutionUniqueName: 'ApprovalsProcesses' }),
      dependency({ requiredType: 'Relationship', requiredName: '3157fad5-43ae-ee11-a569-6045bdf1b5a0', requiredId: '3157fad5-43ae-ee11-a569-6045bdf1b5a0', requiredComponentType: 10, solutionUniqueName: 'ApprovalsProcesses' }),
      dependency({ requiredType: 'Column', requiredName: '11111111-1111-1111-1111-111111111111', requiredId: '11111111-1111-1111-1111-111111111111', requiredComponentType: 2, solutionUniqueName: 'ApprovalsProcesses' }),
    ];
    const resolutions = analyzeDependencies([processes, entities]).resolutions;
    const byName = Object.fromEntries(resolutions.map((item) => [item.dependency.requiredName, item]));
    expect(byName.cams_stage).toMatchObject({ status: 'selected', dependency: { requiredParent: 'cams_businesscase', requiredDisplayName: 'Stage' } });
    expect(byName.cams_case_stakeholder).toMatchObject({ status: 'selected', dependency: { requiredParent: 'cams_stakeholder' } });
    expect(byName.cams_flag.status).toBe('missing');
    const guide = generateInstallationMarkdown([processes, entities]);
    expect(guide).toContain('Column: cams_businesscase.cams_stage');
  });

  it('treats items found only in Microsoft solutions as target environment prerequisites', () => {
    const consumer = solution('consumer');
    consumer.missingDependencies = [dependency({ requiredName: 'cams_widget', requiredId: 'id-1', requiredComponentType: 61,
      environmentSolutions: { status: 'complete', solutions: [{ solutionId: 's', uniqueName: 'msdynce_Sales', isManaged: true }] } })];
    expect(analyzeDependencies([consumer]).resolutions[0]).toMatchObject({ status: 'environment' });
  });

  it('explains a column/table cycle even when the column solution contains a shell of the required table', () => {
    const first = solution('first');
    const second = solution('second');
    const downstream = solution('downstream');
    first.ownedComponentIds = ['table-id'];
    second.ownedComponentIds = ['column-id', 'table-id'];
    first.componentInventory = [{ componentType: 1, objectId: 'table-id', rootComponentBehavior: 1 }];
    second.componentInventory = [
      { componentType: 1, objectId: 'table-id', rootComponentBehavior: 2 },
      { componentType: 2, objectId: 'column-id' },
    ];
    first.entities = [{
      name: 'new_case', logicalName: 'new_case', isCustom: true, relationships: [],
      attributes: [{ name: 'new_flag', metadataId: 'column-id', type: AttributeType.Boolean, required: false, isCustom: true }],
    }];
    first.ownedComponentIds.push('column-id');
    first.missingDependencies = [dependency({
      dependentName: 'new_case', dependentType: 'Table', requiredType: 'Column',
      requiredName: 'new_flag', requiredParent: 'new_case', requiredSchemaName: 'new_Flag', requiredId: 'column-id',
      solutionUniqueName: 'first',
    })];
    second.missingDependencies = [dependency({
      dependentName: 'new_case.new_flag', dependentType: 'Column',
      requiredType: 'Table', requiredName: 'new_case', requiredSchemaName: 'new_Case', requiredId: 'table-id',
      solutionUniqueName: 'second',
    })];
    downstream.metadata.dependencies = [{ solutionName: 'second' }];
    const guide = generateInstallationMarkdown([first, second, downstream]);
    const cycles = guide.slice(guide.indexOf('## Circular Dependencies'), guide.indexOf('## Missing Dependencies and Import Blockers'));
    expect(cycles).toContain('| first | second | Table: new_case | Column: new_case.new_flag | new_Flag | column-id | Import dependency |');
    expect(cycles).toContain('| second | first | Column: new_case.new_flag | Table: new_case | new_Case | table-id | Import dependency |');
    expect(cycles).not.toContain('| downstream |');
    expect(guide).toContain('Waits for blocked prerequisite second.');
    expect(guide).toContain('No solution can be installed until the issues below are resolved.');
    expect(cycles).toContain('earlier base solution');
  });

  it('excludes one-way bridges between separate cycles from the circular evidence table', () => {
    const [first, second, third, fourth] = ['first', 'second', 'third', 'fourth'].map((name) => solution(name));
    first.metadata.dependencies = [{ solutionName: 'second' }];
    second.metadata.dependencies = [{ solutionName: 'first' }, { solutionName: 'third' }];
    third.metadata.dependencies = [{ solutionName: 'fourth' }];
    fourth.metadata.dependencies = [{ solutionName: 'third' }];
    const guide = generateInstallationMarkdown([first, second, third, fourth]);
    const cycles = guide.slice(guide.indexOf('## Circular Dependencies'), guide.indexOf('## Missing Dependencies and Import Blockers'));
    expect(cycles).toContain('| first | second | Solution import | Solution: second |');
    expect(cycles).toContain('| third | fourth | Solution import | Solution: fourth |');
    expect(cycles).not.toContain('| second | third |');
    expect(cycles).toContain('Declared solution dependency');
  });

  it('uses typed connected inventory and honours include-all-columns behaviour but not table shells', () => {
    const consumer = solution('consumer');
    const provider = solution('provider');
    const required = dependency({
      requiredType: 'Column', requiredComponentType: 2, requiredId: 'column-id', requiredName: 'new_flag',
      requiredParent: 'new_case', requiredParentId: 'table-id',
    });
    consumer.missingDependencies = [required];
    provider.componentInventory = [{ componentType: 61, objectId: 'column-id' }];
    provider.ownedComponentIds = ['column-id'];
    expect(analyzeDependencies([consumer, provider]).resolutions[0].status).toBe('missing');
    provider.componentInventory.push({ componentType: 1, objectId: 'table-id', rootComponentBehavior: 2 });
    expect(analyzeDependencies([consumer, provider]).resolutions[0].status).toBe('missing');
    provider.componentInventory.push({ componentType: 1, objectId: 'table-id', rootComponentBehavior: 0 });
    expect(analyzeDependencies([consumer, provider]).resolutions[0].status).toBe('selected');
  });

  it('keeps all blocker row shapes aligned with the extended missing-dependency headers', () => {
    const missing = solution('consumer');
    missing.missingDependenciesError = 'Raw error';
    missing.metadata.dependencies = [{ solutionName: 'absent' }, { solutionName: 'provider', version: '2.0' }];
    missing.missingDependencies = [dependency({})];
    const provider = solution('provider', '1.0');
    const duplicate = solution('duplicate');
    const guide = generateInstallationMarkdown([missing, provider, duplicate, solution('duplicate', '2.0')]);
    const section = guide.slice(guide.indexOf('## Missing Dependencies and Import Blockers')).split('\n## ')[0];
    const rows = section.split('\n').filter((row) => row.startsWith('|'));
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.every((row) => row.split('|').length === 12)).toBe(true);
    expect(section).not.toContain('Raw error');
  });
});

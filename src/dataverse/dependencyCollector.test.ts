import { afterEach, describe, expect, it, vi } from 'vitest';
import { XMLParser } from 'fast-xml-parser';
import type { MissingDependency, ParsedSolution } from '../types/solution';
import { fetchMissingDependencies, findDependencySolutions } from './dependencyCollector';
import { DataverseCollectionCancelledError, withDataverseAbortSignal } from './dataverseClient';
import { generateInstallationMarkdown } from '../generator/localDocumentation';

const guid = (value: number) => `00000000-0000-0000-0000-${String(value).padStart(12, '0')}`;
const parser = new XMLParser({ ignoreAttributes: false });
const dependency = (overrides: Partial<MissingDependency> = {}): MissingDependency => ({
  dependentName: 'Case form', dependentType: 'Form',
  requiredName: 'new_flag', requiredType: 'Column', requiredId: guid(1), requiredComponentType: 2,
  tableLogicalNames: ['new_case'], ...overrides,
});
const membership = (overrides: Record<string, unknown> = {}) => ({
  objectid: guid(1), componenttype: 2, 'provider.solutionid': guid(100),
  'provider.uniquename': 'foundation', 'provider.friendlyname': 'Foundation',
  'provider.version': '2.0.0.0', 'provider.ismanaged': true, ...overrides,
});
const solution = (uniqueName: string, missingDependencies: MissingDependency[] = []): ParsedSolution => ({
  metadata: { uniqueName, displayName: uniqueName, version: '1.0.0.0', publisherName: 'Test', isManaged: false },
  entities: [], optionSets: [], forms: [], views: [], processes: [], apps: [], webResources: [],
  securityRoles: [], fieldSecurityProfiles: [], connectionReferences: [], environmentVariables: [],
  emailTemplates: [], reports: [], dashboards: [], pluginAssemblies: [], warnings: [],
  agents: [], aiModels: [], desktopFlows: [], dataflows: [], customApis: [], offlineProfiles: [], missingDependencies,
});
function installFetch(response: (xml: string) => Promise<DataverseAPI.FetchXmlResult>) {
  const fetch = vi.fn(response);
  vi.stubGlobal('window', { dataverseAPI: { fetchXmlQuery: fetch } });
  return fetch;
}

describe('source-environment prerequisite solution lookup', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('matches exact type/ID pairs, normalises IDs, deduplicates/sorts memberships and leaves inputs unchanged', async () => {
    const fetch = installFetch(async () => ({ value: [
      membership({ objectid: `{${guid(1).toUpperCase()}}` }),
      membership(),
      membership({ 'provider.solutionid': guid(101), 'provider.uniquename': 'additional', 'provider.ismanaged': 'false' }),
      membership({ componenttype: 1, 'provider.uniquename': 'table_only', 'provider.solutionid': guid(102) }),
      membership({ componenttype: 61, 'provider.uniquename': 'wrong_type' }),
      membership({ objectid: guid(99), 'provider.uniquename': 'wrong_id' }),
    ] }));
    const input = [dependency(), dependency({ requiredType: 'Table', requiredComponentType: 1 }), dependency()];
    const original = structuredClone(input);
    const warnings: string[] = [];
    const result = await findDependencySolutions(input, warnings);
    expect(fetch).toHaveBeenCalledTimes(1);
    const query = parser.parse(fetch.mock.calls[0][0]).fetch.entity;
    expect(query['@_name']).toBe('solutioncomponent');
    expect(query.filter.condition).toEqual([
      { '@_attribute': 'objectid', '@_operator': 'in', value: guid(1) },
      { '@_attribute': 'componenttype', '@_operator': 'in', value: [2, 1] },
    ]);
    expect(query['link-entity']).toMatchObject({
      '@_name': 'solution', '@_from': 'solutionid', '@_to': 'solutionid', '@_alias': 'provider',
    });
    expect(result[0].environmentSolutions).toEqual({
      status: 'partial', solutions: [
        { solutionId: guid(101), uniqueName: 'additional', displayName: 'Foundation', version: '2.0.0.0', isManaged: false },
        { solutionId: guid(100), uniqueName: 'foundation', displayName: 'Foundation', version: '2.0.0.0', isManaged: true },
      ],
    });
    expect(result[1].environmentSolutions?.solutions.map((solution) => solution.uniqueName)).toEqual(['table_only']);
    expect(result[2].environmentSolutions).toEqual(result[0].environmentSolutions);
    expect(input).toEqual(original);
    expect(warnings).toEqual([expect.stringContaining('parent-table membership could not be fully checked')]);
  });

  it('chunks unique component IDs into bounded requests rather than scanning every solution', async () => {
    const fetch = installFetch(async () => ({ value: [] }));
    const dependencies = Array.from({ length: 205 }, (_, index) => dependency({ requiredId: guid(index + 1) }));
    const result = await findDependencySolutions([...dependencies, dependencies[0]], []);
    expect(fetch).toHaveBeenCalledTimes(3);
    const batches = fetch.mock.calls.map(([xml]) => parser.parse(xml).fetch.entity.filter.condition[0].value);
    expect(batches.map((batch) => batch.length)).toEqual([100, 100, 5]);
    expect(new Set(batches.flat()).size).toBe(205);
    expect(result.every((item) => item.environmentSolutions?.status === 'partial')).toBe(true);
  });

  it('flags table shells without treating a mixed full/shell membership as shell-only', async () => {
    installFetch(async () => ({ value: [
      membership({ componenttype: 1, rootcomponentbehavior: 2 }),
      membership({ componenttype: 1, rootcomponentbehavior: 2, 'provider.solutionid': guid(101), 'provider.uniquename': 'full_table' }),
      membership({ componenttype: 1, rootcomponentbehavior: 0, 'provider.solutionid': guid(101), 'provider.uniquename': 'full_table' }),
    ] }));
    const result = await findDependencySolutions([dependency({ requiredType: 'Table', requiredComponentType: 1 })], []);
    expect(result[0].environmentSolutions?.solutions).toEqual([
      expect.objectContaining({ uniqueName: 'foundation', tableShellOnly: true }),
      expect.objectContaining({ uniqueName: 'full_table', tableShellOnly: false }),
    ]);
  });

  it('distinguishes no matches from unsupported identities without issuing unscoped queries', async () => {
    const fetch = installFetch(async () => ({ value: [] }));
    const warnings: string[] = [];
    const result = await findDependencySolutions([
      dependency(), dependency({ requiredId: undefined }), dependency({ requiredComponentType: undefined }),
    ], warnings);
    expect(result.map((item) => item.environmentSolutions)).toEqual([
      { status: 'partial', solutions: [] },
      { status: 'unsupported', solutions: [] },
      { status: 'unsupported', solutions: [] },
    ]);
    expect(warnings[0]).toContain('2 import prerequisites');
    expect(warnings[1]).toContain('parent-table membership could not be fully checked');
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(findDependencySolutions([], [])).resolves.toEqual([]);
    await expect(findDependencySolutions([dependency({ requiredId: undefined })], [])).resolves.toMatchObject([
      { environmentSolutions: { status: 'unsupported' } },
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('includes memberships from every reported page', async () => {
    const fetch = installFetch(async (xml) => parser.parse(xml).fetch['@_page'] === '1' ? {
      value: [membership()],
      '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie': '<cookie page="1" />',
      '@Microsoft.Dynamics.CRM.morerecords': true,
    } : {
      value: [membership({ 'provider.solutionid': guid(102), 'provider.uniquename': 'second' })],
      '@Microsoft.Dynamics.CRM.morerecords': false,
    });
    const result = await findDependencySolutions([dependency()], []);
    expect(result[0].environmentSolutions?.solutions.map((solution) => solution.uniqueName)).toEqual(['foundation', 'second']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('finds unselected managed and unmanaged providers through include-all parent tables without counting shells or selected children', async () => {
    const fetch = installFetch(async (xml) => ({ value: xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"') ? [
      membership({ objectid: guid(9), componenttype: 1, rootcomponentbehavior: 0 }),
      membership({ objectid: guid(9), componenttype: 1, rootcomponentbehavior: 0,
        'provider.solutionid': guid(101), 'provider.uniquename': 'unselected_unmanaged', 'provider.ismanaged': false }),
    ] : [] }));
    const inputs = [2, 3, 10, 14, 24, 26, 59, 60].map((type, index) => dependency({
      requiredComponentType: type, requiredId: guid(index + 1), requiredParentId: `{${guid(9)}}`,
    }));
    const results = await findDependencySolutions(inputs, []);
    expect(results.every((item) => item.environmentSolutions?.solutions.length === 2)).toBe(true);
    expect(results[0].environmentSolutions?.solutions).toEqual([
      expect.objectContaining({ uniqueName: 'foundation', isManaged: true, viaTableId: guid(9) }),
      expect.objectContaining({ uniqueName: 'unselected_unmanaged', isManaged: false, viaTableId: guid(9) }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const query = parser.parse(fetch.mock.calls[1][0]).fetch.entity;
    expect(query.filter.condition).toEqual([
      { '@_attribute': 'objectid', '@_operator': 'in', value: guid(9) },
      { '@_attribute': 'componenttype', '@_operator': 'eq', '@_value': '1' },
      { '@_attribute': 'rootcomponentbehavior', '@_operator': 'eq', '@_value': '0' },
    ]);
    expect(query['link-entity'].filter).toBeUndefined();
  });

  it('prefers direct membership evidence over implicit membership in the same provider', async () => {
    installFetch(async (xml) => ({ value: xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"')
      ? [membership({ objectid: guid(9), componenttype: 1, rootcomponentbehavior: 0 })] : [membership()] }));
    const [result] = await findDependencySolutions([dependency({ requiredParentId: guid(9) })], []);
    expect(result.environmentSolutions?.solutions).toHaveLength(1);
    expect(result.environmentSolutions?.solutions[0].viaTableId).toBeUndefined();
  });

  it('resolves and caches logical table names when dependency records omit parent IDs', async () => {
    const fetchXmlQuery = vi.fn(async () => ({ value: [] }));
    const getEntityMetadata = vi.fn(async () => ({ MetadataId: `{${guid(9)}}` }));
    vi.stubGlobal('window', { dataverseAPI: { fetchXmlQuery, getEntityMetadata } });
    const results = await findDependencySolutions([
      dependency({ requiredParent: 'new_case' }),
      dependency({ requiredParent: 'NEW_CASE', requiredId: guid(2), requiredParentId: guid(0) }),
    ], []);
    expect(getEntityMetadata).toHaveBeenCalledExactlyOnceWith('new_case', true, ['MetadataId']);
    expect(fetchXmlQuery).toHaveBeenCalledTimes(2);
    expect(results.every((item) => item.environmentSolutions?.status === 'complete')).toBe(true);
    expect(results.every((item) => item.requiredParentId === guid(9))).toBe(true);
  });

  it('does not infer table inclusion for unrelated component types or zero/unknown parents', async () => {
    const fetch = installFetch(async () => ({ value: [] }));
    const results = await findDependencySolutions([
      dependency({ requiredComponentType: 61, requiredParentId: guid(9) }),
      dependency({ requiredParentId: guid(0) }),
      dependency(),
    ], []);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(results.every((item) => item.environmentSolutions?.solutions.length === 0)).toBe(true);
    expect(results.map((item) => item.environmentSolutions?.status)).toEqual(['complete', 'partial', 'partial']);
  });

  it('pages and chunks parent-table membership searches', async () => {
    const fetch = installFetch(async (xml) => {
      if (!xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"')) return { value: [] };
      return parser.parse(xml).fetch['@_page'] === '1' ? {
        value: [membership({ objectid: guid(1001), componenttype: 1, rootcomponentbehavior: 0 })],
        '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie': '<cookie page="1" />',
        '@Microsoft.Dynamics.CRM.morerecords': true,
      } : {
        value: [membership({ objectid: guid(1001), componenttype: 1, rootcomponentbehavior: 0,
          'provider.solutionid': guid(102), 'provider.uniquename': 'second_page' })],
        '@Microsoft.Dynamics.CRM.morerecords': false,
      };
    });
    const results = await findDependencySolutions(Array.from({ length: 205 }, (_, index) =>
      dependency({ requiredId: guid(index + 1), requiredParentId: guid(1001 + index) })), []);
    const batches = fetch.mock.calls.filter(([xml]) => xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"'));
    expect(batches).toHaveLength(6);
    expect(batches.filter(([xml]) => parser.parse(xml).fetch['@_page'] === '1')
      .map(([xml]) => parser.parse(xml).fetch.entity.filter.condition[0].value.length)).toEqual([100, 100, 5]);
    expect(results[0].environmentSolutions?.solutions.map((item) => item.uniqueName)).toEqual(['foundation', 'second_page']);
  });

  it.each(['parent query', 'invalid inclusion', 'unexpected parent', 'invalid solution'] as const)('retains direct matches and reports a partial search after %s failures', async (failure) => {
    const fetchXmlQuery = vi.fn(async (xml: string) => {
      if (!xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"')) return { value: [membership()] };
      if (failure === 'parent query') throw new Error('Parent membership access denied');
      return { value: [membership({
        objectid: failure === 'unexpected parent' ? guid(99) : guid(9), componenttype: 1,
        rootcomponentbehavior: failure === 'invalid inclusion' ? 2 : 0,
        ...(failure === 'invalid solution' ? { 'provider.solutionid': undefined } : {}),
      })] };
    });
    vi.stubGlobal('window', { dataverseAPI: {
      fetchXmlQuery, getEntityMetadata: vi.fn(async () => { throw new Error('Table metadata access denied'); }),
    } });
    const warnings: string[] = [];
    const [result, unrelated] = await findDependencySolutions([
      dependency({ requiredParentId: guid(9) }),
      dependency({ requiredId: guid(2), requiredType: 'Web Resource', requiredComponentType: 61 }),
    ], warnings);
    expect(result.environmentSolutions).toMatchObject({ status: 'partial', solutions: [{ uniqueName: 'foundation' }] });
    expect(unrelated.environmentSolutions).toEqual({ status: 'complete', solutions: [] });
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('parent-table solution membership');
    expect(warnings[0]).toContain(failure === 'parent query' ? 'Parent membership access denied'
      : failure === 'invalid solution' ? 'without a solution identity' : 'invalid include-subcomponents');
    expect(warnings[1]).toContain('parent-table membership could not be fully checked');
    const guide = generateInstallationMarkdown([solution('consumer', [result]), solution('foundation')]);
    expect(guide).toContain('| 1 | foundation |');
    expect(guide).toContain('| 2 | consumer |');
    expect(guide).toContain('parent-table search incomplete — see Diagnostics');
  });

  it('retains direct memberships while reporting an incomplete parent-table search', async () => {
    const fetchXmlQuery = vi.fn(async (xml: string) => (xml.includes('value="0"') ? { value: [] } : { value: [membership()] }));
    const getEntityMetadata = vi.fn(async (table: string) => {
      if (table === 'new_broken') throw new Error('Table metadata access denied');
      return { MetadataId: guid(9) };
    });
    vi.stubGlobal('window', { dataverseAPI: { fetchXmlQuery, getEntityMetadata } });
    const warnings: string[] = [];
    const results = await findDependencySolutions([
      dependency({ requiredParent: 'new_broken' }),
      dependency({ requiredParent: 'new_broken', requiredId: guid(2) }),
      dependency({ requiredParent: 'new_case', requiredId: guid(3) }),
    ], warnings);
    expect(results[0].environmentSolutions).toMatchObject({ status: 'partial', solutions: [{ uniqueName: 'foundation' }] });
    expect(results[1].environmentSolutions).toEqual({ status: 'partial', solutions: [] });
    expect(results[2].environmentSolutions).toEqual({ status: 'complete', solutions: [] });
    expect(getEntityMetadata).toHaveBeenCalledTimes(2);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('Parent table new_broken could not be resolved');
    expect(warnings[1]).toContain('parent-table membership could not be fully checked for 2 import prerequisites');
  });

  it('searches system form memberships under both form component types', async () => {
    const fetch = installFetch(async () => ({ value: [membership({ componenttype: 60 })] }));
    const [result] = await findDependencySolutions([dependency({ requiredType: 'Form', requiredComponentType: 24 })], []);
    expect(fetch.mock.calls[0][0]).toContain('<value>24</value><value>60</value>');
    expect(result.environmentSolutions?.solutions.map((item) => item.uniqueName)).toEqual(['foundation']);
  });

  it.each(['permission', 'incomplete', 'malformed'] as const)('reports %s failures as unavailable, not no matches', async (failure) => {
    installFetch(async () => {
      if (failure === 'permission') throw new Error('Membership access denied');
      if (failure === 'incomplete') return { value: [membership()], '@Microsoft.Dynamics.CRM.morerecords': true };
      return { value: [membership(), membership({ 'provider.solutionid': guid(101), 'provider.uniquename': undefined })] };
    });
    const warnings: string[] = [];
    const result = await findDependencySolutions([dependency()], warnings);
    expect(result[0].environmentSolutions).toEqual({ status: 'unavailable', solutions: [] });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('could not be retrieved');
  });

  it('rejects a truncated membership inventory at the shared paging safety limit', async () => {
    const fetch = installFetch(async () => ({ value: Array.from({ length: 5000 }, () => membership()) }));
    const warnings: string[] = [];
    const result = await findDependencySolutions([dependency()], warnings);
    expect(result[0].environmentSolutions).toEqual({ status: 'unavailable', solutions: [] });
    expect(warnings[0]).toContain('100000-row safety limit');
    expect(fetch).toHaveBeenCalledTimes(20);
  });

  it('propagates cancellation, including cancellation during the final request', async () => {
    const controller = new AbortController();
    installFetch(async () => {
      controller.abort();
      return { value: [] };
    });
    const warnings: string[] = [];
    await expect(withDataverseAbortSignal(controller.signal, () => findDependencySolutions([dependency()], warnings)))
      .rejects.toBeInstanceOf(DataverseCollectionCancelledError);
    expect(warnings).toEqual([]);
  });

  it('propagates cancellation during the parent-table search after finding a direct match', async () => {
    const controller = new AbortController();
    installFetch(async (xml) => {
      if (xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"')) {
        controller.abort();
        return { value: [] };
      }
      return { value: [membership()] };
    });
    const warnings: string[] = [];
    await expect(withDataverseAbortSignal(controller.signal, () => findDependencySolutions([
      dependency({ requiredParentId: guid(9) }),
    ], warnings))).rejects.toBeInstanceOf(DataverseCollectionCancelledError);
    expect(warnings).toEqual([]);
  });

  it('retains table/column logical names, schema names, labels and parent IDs from the dependency API', async () => {
    const fetch = vi.fn(async (xml: string) => ({ value: xml.includes('<entity name="systemform">')
      ? [{ name: 'Case form', objecttypecode: 'new_case' }]
      : xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"') ? [] : [membership()] }));
    const getEntityRelatedMetadata = vi.fn(async () => ({ value: [{
      MetadataId: `{${guid(1)}}`, LogicalName: 'new_flag', SchemaName: 'new_Flag',
      DisplayName: { UserLocalizedLabel: { Label: 'Flag' } },
    }] }));
    vi.stubGlobal('window', { dataverseAPI: {
      fetchXmlQuery: fetch, getEntityRelatedMetadata,
      getEntityMetadata: vi.fn(async () => ({
        LogicalName: 'new_case', SchemaName: 'new_Case', DisplayName: { UserLocalizedLabel: { Label: 'Case' } },
      })),
      queryData: vi.fn(async () => ({ value: [{
        dependentcomponenttype: 60, dependentcomponentobjectid: guid(3),
        requiredcomponenttype: 2, requiredcomponentobjectid: `{${guid(1)}}`, requiredcomponentparentid: guid(2),
      }] })),
    } });
    const warnings: string[] = [];
    const result = await fetchMissingDependencies('consumer', warnings);
    expect(result[0]).toMatchObject({
      dependentName: 'Case form', dependentType: 'Form',
      requiredName: 'new_flag', requiredSchemaName: 'new_Flag', requiredDisplayName: 'Flag',
      requiredType: 'Column', requiredComponentType: 2, requiredId: guid(1),
      requiredParent: 'new_case', requiredParentDisplayName: 'Case', requiredParentId: guid(2),
      environmentSolutions: { status: 'complete', solutions: [{ uniqueName: 'foundation' }] },
    });
    expect(getEntityRelatedMetadata).toHaveBeenCalledWith('new_case', 'Attributes', ['MetadataId', 'LogicalName', 'SchemaName', 'DisplayName']);
    expect(warnings).toEqual([]);
  });

  it('resolves GUID-only relationship, plugin-step column and solution-aware prerequisites and searches every related table', async () => {
    const fetch = vi.fn(async (xml: string) => {
      if (xml.includes('<entity name="sdkmessageprocessingstep">')) return { value: [{ name: 'Update of new_case', 'filter.primaryobjecttypecode': 'new_case' }] };
      if (xml.includes('<entity name="solutioncomponentdefinition">')) return { value: [{ primaryentityname: 'new_widget', name: 'new_widget' }] };
      if (xml.includes('<entity name="new_widget">')) return { value: [{ new_name: 'Widget A' }] };
      if (xml.includes('<entity name="workflow">')) return { value: [{ name: 'Flow', primaryentity: 'new_case' }] };
      return { value: [] };
    });
    const queryData = vi.fn(async (query: string) => {
      if (query.startsWith('RelationshipDefinitions')) {
        if (query.includes('$top=')) throw new Error('The query parameter $top is not supported');
        return { value: [{ MetadataId: guid(2), SchemaName: 'new_case_contact', ReferencingEntity: 'new_case', ReferencedEntity: 'contact' }] };
      }
      return { value: [
        { dependentcomponenttype: 92, dependentcomponentobjectid: guid(5), requiredcomponenttype: 2, requiredcomponentobjectid: guid(1) },
        { dependentcomponenttype: 29, dependentcomponentobjectid: guid(6), requiredcomponenttype: 10, requiredcomponentobjectid: guid(2) },
        { dependentcomponenttype: 29, dependentcomponentobjectid: guid(6), requiredcomponenttype: 10031, requiredcomponentobjectid: guid(3) },
      ] };
    });
    const getEntityMetadata = vi.fn(async (name: string) => (name === 'new_widget'
      ? { PrimaryIdAttribute: 'new_widgetid', PrimaryNameAttribute: 'new_name', DisplayName: { UserLocalizedLabel: { Label: 'Widget' } } }
      : { MetadataId: name === 'new_case' ? guid(8) : guid(9) }));
    const getEntityRelatedMetadata = vi.fn(async () => ({ value: [{ MetadataId: guid(1), LogicalName: 'new_status', SchemaName: 'new_Status' }] }));
    vi.stubGlobal('window', { dataverseAPI: { fetchXmlQuery: fetch, queryData, getEntityMetadata, getEntityRelatedMetadata } });
    const warnings: string[] = [];
    const [column, relationship, widget] = await fetchMissingDependencies('consumer', warnings);
    expect(column).toMatchObject({ requiredName: 'new_status', requiredParent: 'new_case', requiredType: 'Column', requiredParentId: guid(8) });
    expect(relationship).toMatchObject({ requiredName: 'new_case_contact', requiredParent: 'new_case', requiredRelatedTables: ['new_case', 'contact'] });
    expect(widget).toMatchObject({ requiredName: 'Widget A', requiredType: 'Widget', requiredComponentType: 10031 });
    const relationshipQueries = queryData.mock.calls.map(([query]) => query).filter((query) => query.startsWith('RelationshipDefinitions'));
    expect(relationshipQueries).toHaveLength(1);
    expect(relationshipQueries[0]).toContain('/Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata?');
    expect(relationshipQueries[0]).toContain(`$filter=${encodeURIComponent(`MetadataId eq ${guid(2)}`)}`);
    expect(relationshipQueries[0]).not.toContain('$top=');
    expect(getEntityMetadata).toHaveBeenCalledWith('contact', true, ['MetadataId']);
    const parentQuery = fetch.mock.calls.map(([xml]) => xml).find((xml) => xml.includes('value="0"'));
    expect(parentQuery).toContain(guid(8));
    expect(parentQuery).toContain(guid(9));
    expect(warnings).toEqual([]);
  });

  it('distinguishes a connection reference logical name from its display name in the installation guide', async () => {
    let includeLogicalName = true;
    const fetchXmlQuery = vi.fn(async (xml: string) => {
      if (xml.includes('<entity name="solutioncomponentdefinition">')) return { value: [{ primaryentityname: 'connectionreference' }] };
      if (xml.includes('<entity name="workflow">')) return { value: [{ name: 'Process' }] };
      if (xml.includes('<entity name="connectionreference">')) return { value: [{
        connectionreferencedisplayname: 'External identity',
        ...(includeLogicalName ? { connectionreferencelogicalname: 'new_external_identity' } : {}),
      }] };
      return { value: [] };
    });
    const queryData = vi.fn(async () => ({ value: [{
      dependentcomponenttype: 29, dependentcomponentobjectid: guid(6), requiredcomponenttype: 10031, requiredcomponentobjectid: guid(1),
    }] }));
    const getEntityMetadata = vi.fn(async () => ({
      PrimaryIdAttribute: 'connectionreferenceid', PrimaryNameAttribute: 'connectionreferencedisplayname',
      DisplayName: { UserLocalizedLabel: { Label: 'Connection Reference' } },
    }));
    vi.stubGlobal('window', { dataverseAPI: { queryData, fetchXmlQuery, getEntityMetadata } });
    const warnings: string[] = [];
    const [dependencyWithSchema] = await fetchMissingDependencies('consumer', warnings);
    expect(dependencyWithSchema).toMatchObject({
      requiredName: 'new_external_identity', requiredSchemaName: 'new_external_identity',
      requiredDisplayName: 'External identity', requiredType: 'Connection Reference',
    });
    expect(fetchXmlQuery.mock.calls.some(([xml]) => xml.includes('<attribute name="connectionreferencelogicalname" />'))).toBe(true);
    const guide = generateInstallationMarkdown([solution('consumer', [dependencyWithSchema])]);
    expect(guide).toContain('Connection Reference: new_external_identity "External identity"');
    expect(guide).toContain(`| new_external_identity | ${guid(1)} |`);
    expect(warnings).toEqual([]);

    includeLogicalName = false;
    const incompleteWarnings: string[] = [];
    const [dependencyWithoutSchema] = await fetchMissingDependencies('consumer', incompleteWarnings);
    expect(dependencyWithoutSchema).toMatchObject({ requiredName: 'External identity', requiredDisplayName: 'External identity' });
    expect(dependencyWithoutSchema.requiredSchemaName).toBeUndefined();
    expect(generateInstallationMarkdown([solution('consumer', [dependencyWithoutSchema])])).toContain(`| Unknown / not supplied | ${guid(1)} |`);
    expect(incompleteWarnings).toEqual([expect.stringContaining('schema name')]);
  });

  it('finds selected include-all providers for one-to-many and many-to-many relationships in the installation guide', async () => {
    const queryData = vi.fn(async (query: string) => {
      if (query.startsWith('RetrieveMissingDependencies')) return { value: [
        { dependentcomponenttype: 29, dependentcomponentobjectid: guid(6), requiredcomponenttype: 10, requiredcomponentobjectid: guid(2) },
        { dependentcomponenttype: 29, dependentcomponentobjectid: guid(6), requiredcomponenttype: 10, requiredcomponentobjectid: guid(3) },
      ] };
      if (query.includes('$top=')) throw new Error('The query parameter $top is not supported');
      if (query.includes('OneToManyRelationshipMetadata') && query.includes(guid(2))) return { value: [{
        MetadataId: guid(2), SchemaName: 'new_case_parent', ReferencingEntity: 'new_case', ReferencedEntity: 'new_parent',
      }] };
      if (query.includes('ManyToManyRelationshipMetadata') && query.includes(guid(3))) return { value: [{
        MetadataId: guid(3), SchemaName: 'new_case_team', Entity1LogicalName: 'new_case', Entity2LogicalName: 'new_team',
      }] };
      return { value: [] };
    });
    const fetchXmlQuery = vi.fn(async (xml: string) => {
      if (xml.includes('<entity name="workflow">')) return { value: [{ name: 'Process', primaryentity: 'new_case' }] };
      if (xml.includes('attribute="rootcomponentbehavior" operator="eq" value="0"')) return { value: [
        membership({ objectid: guid(9), componenttype: 1, rootcomponentbehavior: 0, 'provider.uniquename': 'ApprovalsEntities' }),
        membership({ objectid: guid(10), componenttype: 1, rootcomponentbehavior: 0, 'provider.uniquename': 'ApprovalsEntities' }),
      ] };
      return { value: [] };
    });
    const tableIds: Record<string, string> = { new_case: guid(8), new_parent: guid(9), new_team: guid(10) };
    const getEntityMetadata = vi.fn(async (name: string) => ({ MetadataId: tableIds[name] }));
    vi.stubGlobal('window', { dataverseAPI: { queryData, fetchXmlQuery, getEntityMetadata } });
    const warnings: string[] = [];
    const dependencies = await fetchMissingDependencies('ApprovalsProcesses', warnings);
    expect(dependencies).toHaveLength(2);
    expect(dependencies[0]).toMatchObject({
      requiredName: 'new_case_parent', requiredRelatedTables: ['new_case', 'new_parent'],
      environmentSolutions: { status: 'complete', solutions: [{ uniqueName: 'ApprovalsEntities', viaTableId: guid(9), viaTableName: 'new_parent' }] },
    });
    expect(dependencies[1]).toMatchObject({
      requiredName: 'new_case_team', requiredRelatedTables: ['new_team', 'new_case'],
      environmentSolutions: { status: 'complete', solutions: [{ uniqueName: 'ApprovalsEntities', viaTableId: guid(10), viaTableName: 'new_team' }] },
    });
    const guide = generateInstallationMarkdown([solution('ApprovalsProcesses', dependencies), solution('ApprovalsEntities')]);
    expect(guide).toContain('| 1 | ApprovalsEntities |');
    expect(guide).toContain('| 2 | ApprovalsProcesses |');
    expect(guide).toContain('via table new_parent (includes all subcomponents)');
    expect(guide).toContain('via table new_team (includes all subcomponents)');
    expect(guide).not.toContain('| ApprovalsProcesses | Missing import dependencies. |');
    expect(warnings).toEqual([]);
    expect(queryData.mock.calls.filter(([query]) => query.includes('ManyToManyRelationshipMetadata'))).toHaveLength(1);
  });

  it('reports an incomplete location search when relationship metadata cannot be read, while retaining selected-provider evidence', async () => {
    const queryData = vi.fn(async (query: string) => {
      if (query.startsWith('RetrieveMissingDependencies')) return { value: [{
        dependentcomponenttype: 29, dependentcomponentobjectid: guid(6), requiredcomponenttype: 10, requiredcomponentobjectid: guid(2),
      }] };
      throw new Error('Relationship metadata access denied');
    });
    const fetchXmlQuery = vi.fn(async (xml: string) => ({ value: xml.includes('<entity name="workflow">')
      ? [{ name: 'Process', primaryentity: 'new_case' }] : [] }));
    vi.stubGlobal('window', { dataverseAPI: { queryData, fetchXmlQuery } });
    const warnings: string[] = [];
    const dependencies = await fetchMissingDependencies('ApprovalsProcesses', warnings);
    expect(dependencies[0].environmentSolutions).toEqual({ status: 'partial', solutions: [] });
    expect(warnings).toEqual([
      expect.stringContaining('Relationship metadata access denied'),
      expect.stringContaining('parent-table membership could not be fully checked'),
    ]);

    const provider = solution('ApprovalsEntities');
    provider.componentInventory = [{ componentType: 1, objectId: guid(8), rootComponentBehavior: 0 }];
    provider.entities = [{
      name: 'new_case', logicalName: 'new_case', metadataId: guid(8), isCustom: true, attributes: [],
      relationships: [{ metadataId: guid(2), name: 'new_case_parent', type: 'OneToMany', referencedEntity: 'account', referencingEntity: 'new_case' }],
    }];
    const guide = generateInstallationMarkdown([solution('ApprovalsProcesses', dependencies), provider]);
    expect(guide).toContain('| 1 | ApprovalsEntities |');
    expect(guide).toContain('| 2 | ApprovalsProcesses |');
    expect(guide).toContain('No direct membership found; parent-table search incomplete — see Diagnostics');
    expect(guide).not.toContain('No matching solution membership found (current permissions)');
  });

  it('does not convert label-lookup cancellation into an unresolved component warning', async () => {
    vi.stubGlobal('window', { dataverseAPI: {
      queryData: vi.fn(async () => ({ value: [{
        dependentcomponenttype: 1, dependentcomponentobjectid: guid(2),
        requiredcomponenttype: 1, requiredcomponentobjectid: guid(1),
      }] })),
      getEntityMetadata: vi.fn(async () => { throw new DataverseCollectionCancelledError(); }),
    } });
    const warnings: string[] = [];
    await expect(fetchMissingDependencies('consumer', warnings)).rejects.toBeInstanceOf(DataverseCollectionCancelledError);
    expect(warnings).toEqual([]);
  });
});

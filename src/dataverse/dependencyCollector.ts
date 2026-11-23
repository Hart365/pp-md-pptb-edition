/**
 * @file dependencyCollector.ts
 * @description Builds solution runtime dependency edges and reads authoritative installation/import prerequisites (RetrieveMissingDependencies).
 */

import type {
  ParsedSolution,
  DataverseDependencyEdge,
  MissingDependency,
} from '../types/solution';
import { dependencyComponentType, isTableSubcomponent } from '../generator/missingDependencies';
import {
  asNumber, asOptionalBoolean, asString, buildInConditions, escapeXml,
  fetchXmlQuery, fetchXmlQueryForIds, getLabel, isCollectionCancelledError, queryDataverse, referenceId, runDataverseRequest, throwIfDataverseCollectionCancelled, warningMessage,
} from './dataverseClient';
import { queryRelationshipDefinitions } from './relationshipMetadata';

export function collectDataverseDependencyEdgesFromSolution(
  solution: Pick<ParsedSolution, 'entities' | 'forms' | 'views' | 'apps' | 'processes' | 'connectionReferences' | 'environmentVariables' | 'pluginAssemblies'>,
): DataverseDependencyEdge[] {
  const runtimeEdges: DataverseDependencyEdge[] = [];

  solution.forms.forEach((form) => {
    if (form.entityLogicalName) {
      runtimeEdges.push({
        dependentName: form.displayName || form.name,
        dependentType: 'Form',
        requiredName: form.entityLogicalName,
        requiredType: 'Table',
      });
    }
  });

  solution.views.forEach((view) => {
    if (view.entityLogicalName) {
      runtimeEdges.push({
        dependentName: view.displayName || view.name,
        dependentType: 'View',
        requiredName: view.entityLogicalName,
        requiredType: 'Table',
      });
    }
  });

  solution.apps.forEach((app) => {
    const appName = app.displayName || app.name;
    (app.entities ?? []).forEach((entityName) => {
      runtimeEdges.push({
        dependentName: appName,
        dependentType: 'App',
        requiredName: entityName,
        requiredType: 'Table',
      });
    });

    (app.connectors ?? []).forEach((connectorName) => {
      runtimeEdges.push({
        dependentName: appName,
        dependentType: 'App',
        requiredName: connectorName,
        requiredType: 'Connector',
      });
    });
  });

  const connectionRefCandidates = solution.connectionReferences
    .flatMap((reference) => [reference.name, reference.displayName])
    .filter((value): value is string => !!value);
  const envVarCandidates = solution.environmentVariables
    .flatMap((envVar) => [envVar.schemaName, envVar.displayName])
    .filter((value): value is string => !!value);

  solution.processes.forEach((process) => {
    const processName = process.displayName || process.name;
    const relatedTables = [process.primaryEntity, ...(process.relatedEntities ?? [])].filter((value): value is string => !!value);

    relatedTables.forEach((tableName) => {
      runtimeEdges.push({
        dependentName: processName,
        dependentType: 'Process',
        requiredName: tableName,
        requiredType: 'Table',
      });
    });

    const usedRefs = process.flowConnectionReferences?.length
      ? process.flowConnectionReferences
      : [];
    usedRefs.forEach((referenceName) => {
      runtimeEdges.push({
        dependentName: processName,
        dependentType: 'Process',
        requiredName: referenceName,
        requiredType: 'Connection Reference',
      });
    });

    const usedEnvVars = process.flowEnvironmentVariables?.length
      ? process.flowEnvironmentVariables
      : [];
    usedEnvVars.forEach((envVarName) => {
      runtimeEdges.push({
        dependentName: processName,
        dependentType: 'Process',
        requiredName: envVarName,
        requiredType: 'Environment Variable',
      });
    });

    if (process.flowDefinition && (process.flowConnectionReferences?.length ?? 0) === 0) {
      const flowText = JSON.stringify(process.flowDefinition).toLowerCase();
      connectionRefCandidates.filter((candidate) => flowText.includes(candidate.toLowerCase())).forEach((candidate) => {
        runtimeEdges.push({
          dependentName: processName,
          dependentType: 'Process',
          requiredName: candidate,
          requiredType: 'Connection Reference',
        });
      });

      envVarCandidates.filter((candidate) => flowText.includes(candidate.toLowerCase())).forEach((candidate) => {
        runtimeEdges.push({
          dependentName: processName,
          dependentType: 'Process',
          requiredName: candidate,
          requiredType: 'Environment Variable',
        });
      });
    }
  });

  solution.pluginAssemblies.forEach((assembly) => {
    assembly.steps.forEach((step) => {
      if (!step.primaryEntity) return;
      runtimeEdges.push({
        dependentName: `${assembly.assemblyName} :: ${step.name}`,
        dependentType: 'Plugin Step',
        requiredName: step.primaryEntity,
        requiredType: 'Table',
      });
    });
  });

  const solutionTables = new Set(solution.entities.map((entity) => entity.logicalName.toLowerCase()));
  const scopedEdges = runtimeEdges.filter((edge) => (
    edge.requiredType !== 'Table' || solutionTables.has(edge.requiredName.toLowerCase())
  ));

  return Array.from(new Map(
    scopedEdges.map((edge) => [`${edge.dependentType}|${edge.dependentName}|${edge.requiredType}|${edge.requiredName}`.toLowerCase(), edge]),
  ).values());
}

export interface DependencyComponentLabel {
  name: string;
  schemaName?: string;
  displayName?: string;
  table?: string;
  tableDisplayName?: string;
  /** Every table a relationship links, so include-all-subcomponents membership of either table can be searched. */
  relatedTables?: string[];
  /** Display name for solution-aware component types (type codes of 10000 and above). */
  typeName?: string;
}

export async function findDependencySolutions(dependencies: MissingDependency[], warnings: string[]): Promise<MissingDependency[]> {
  throwIfDataverseCollectionCancelled();
  const searchable = dependencies.flatMap((dependency) => {
    const type = dependency.requiredComponentType;
    const id = referenceId(dependency.requiredId);
    return id && typeof type === 'number' && Number.isInteger(type) && type >= 0
      ? [{ dependency, type, id }] : [];
  });
  const identities = new Map(searchable.map((item) => [item.dependency, item]));
  const unsupportedCount = dependencies.length - searchable.length;
  if (unsupportedCount) warnings.push(`Source-environment solution membership could not be searched for ${unsupportedCount} import prerequisites without a component ID and numeric component type.`);
  const results = new Map<string, NonNullable<MissingDependency['environmentSolutions']>['solutions']>();
  const key = (type: number, id: string) => `${type}|${referenceId(id)}`;
  searchable.forEach(({ type, id }) => results.set(key(type, id), []));
  const parents = new Map<MissingDependency, string[]>();
  let status: 'complete' | 'unavailable' = 'complete';
  const unresolvedParents = new Set<MissingDependency>();
  try {
    const tableIds = new Map<string, string>();
    const tableNames = new Map<string, string>();
    const tableId = async (name: string) => {
      const tableName = name.trim().toLowerCase();
      if (tableIds.has(tableName)) return tableIds.get(tableName) ?? '';
      let resolved: string;
      try {
        const metadata = await runDataverseRequest(() => window.dataverseAPI.getEntityMetadata(tableName, true, ['MetadataId']));
        throwIfDataverseCollectionCancelled();
        resolved = referenceId(metadata.MetadataId);
        if (!resolved || resolved === '00000000-0000-0000-0000-000000000000') {
          throw new Error('Dataverse did not return the table ID.');
        }
      } catch (error) {
        if (isCollectionCancelledError(error)) throw error;
        warnings.push(warningMessage(`Parent table ${tableName} could not be resolved for the source-environment solution search; its child components are matched by direct membership only`, error));
        resolved = '';
      }
      tableIds.set(tableName, resolved);
      if (resolved) tableNames.set(resolved, tableName);
      return resolved;
    };
    for (const { dependency } of searchable) {
      if (!isTableSubcomponent(dependency)) continue;
      const ids = new Set<string>();
      let unresolved = false;
      const rawDirectId = referenceId(dependency.requiredParentId);
      const directId = rawDirectId === '00000000-0000-0000-0000-000000000000' ? '' : rawDirectId;
      if (directId) ids.add(directId);
      const names = [...new Set([dependency.requiredParent, ...(dependency.requiredRelatedTables ?? [])]
        .filter((name): name is string => !!name?.trim()).map((name) => name.trim().toLowerCase()))];
      for (const name of directId && !dependency.requiredRelatedTables?.length ? [] : names) {
        const resolved = await tableId(name);
        if (resolved) ids.add(resolved);
        else unresolved = true;
      }
      if (ids.size) parents.set(dependency, [...ids]);
      if (unresolved || !ids.size) unresolvedParents.add(dependency);
    }
    const types = [...new Set(searchable.flatMap(({ type }) => (type === 24 || type === 60 ? ['24', '60'] : [String(type)])))];
    const rows = await fetchXmlQueryForIds(searchable.map(({ id }) => id), (condition) => `
      <fetch><entity name="solutioncomponent">
        <attribute name="objectid" /><attribute name="componenttype" /><attribute name="rootcomponentbehavior" />
        <filter>${condition}${buildInConditions('componenttype', types)}</filter>
        <link-entity name="solution" from="solutionid" to="solutionid" alias="provider">
          <attribute name="solutionid" /><attribute name="uniquename" /><attribute name="friendlyname" />
          <attribute name="version" /><attribute name="ismanaged" />
        </link-entity>
      </entity></fetch>`, 'objectid');
    throwIfDataverseCollectionCancelled();
    const register = (row: Record<string, unknown>, componentType: number, objectId: string, viaTableId?: string) => {
      const matches = results.get(key(componentType, objectId));
      if (!matches) return;
      const solutionId = referenceId(row['provider.solutionid']);
      const uniqueName = asString(row['provider.uniquename']).trim();
      if (!solutionId || !uniqueName) throw new Error('Dataverse returned a solution membership record without a solution identity.');
      const tableShellOnly = componentType === 1 && asNumber(row.rootcomponentbehavior, -1) === 2;
      const viaTableName = viaTableId ? tableNames.get(viaTableId) : undefined;
      const existing = matches.find((solution) => solution.solutionId === solutionId);
      if (existing) {
        if (!tableShellOnly && existing.tableShellOnly) existing.tableShellOnly = false;
      } else {
        matches.push({
          solutionId, uniqueName,
          displayName: asString(row['provider.friendlyname']) || undefined,
          version: asString(row['provider.version']) || undefined,
          isManaged: asOptionalBoolean(row['provider.ismanaged']),
          ...(tableShellOnly ? { tableShellOnly } : {}),
          ...(viaTableId ? { viaTableId, ...(viaTableName ? { viaTableName } : {}) } : {}),
        });
      }
    };
    for (const row of rows) {
      const objectId = referenceId(row.objectid);
      const componentType = asNumber(row.componenttype, -1);
      if (!objectId || !Number.isInteger(componentType) || componentType < 0) {
        throw new Error('Dataverse returned a solution membership record without a valid component identity.');
      }
      register(row, componentType, objectId);
      if (componentType === 24 || componentType === 60) register(row, componentType === 24 ? 60 : 24, objectId);
    }
    const childrenByParent = new Map<string, typeof searchable>();
    for (const item of searchable) {
      for (const parentId of parents.get(item.dependency) ?? []) {
        const children = childrenByParent.get(parentId) ?? [];
        children.push(item);
        childrenByParent.set(parentId, children);
      }
    }
    try {
      const parentRows = await fetchXmlQueryForIds([...childrenByParent.keys()], (condition) => `
        <fetch><entity name="solutioncomponent">
          <attribute name="objectid" /><attribute name="componenttype" /><attribute name="rootcomponentbehavior" />
          <filter>${condition}
            <condition attribute="componenttype" operator="eq" value="1" />
            <condition attribute="rootcomponentbehavior" operator="eq" value="0" />
          </filter>
          <link-entity name="solution" from="solutionid" to="solutionid" alias="provider">
            <attribute name="solutionid" /><attribute name="uniquename" /><attribute name="friendlyname" />
            <attribute name="version" /><attribute name="ismanaged" />
          </link-entity>
        </entity></fetch>`, 'objectid');
      throwIfDataverseCollectionCancelled();
      for (const row of parentRows) {
        const parentId = referenceId(row.objectid);
        if (!parentId || !childrenByParent.has(parentId) || asNumber(row.componenttype, -1) !== 1 || asNumber(row.rootcomponentbehavior, -1) !== 0) {
          throw new Error('Dataverse returned an invalid include-subcomponents table membership record.');
        }
        for (const { type, id } of childrenByParent.get(parentId) ?? []) register(row, type, id, parentId);
      }
    } catch (error) {
      if (isCollectionCancelledError(error)) throw error;
      throwIfDataverseCollectionCancelled();
      parents.forEach((_ids, dependency) => unresolvedParents.add(dependency));
      warnings.push(warningMessage('Source-environment parent-table solution membership for import prerequisites could not be retrieved; direct membership was checked, but include-all-table providers may be missing', error));
    }
    if (unresolvedParents.size) {
      warnings.push(`Source-environment parent-table membership could not be fully checked for ${unresolvedParents.size} import prerequisite${unresolvedParents.size === 1 ? '' : 's'}; direct membership was checked, but include-all-table providers may be missing.`);
    }
  } catch (error) {
    if (isCollectionCancelledError(error)) throw error;
    throwIfDataverseCollectionCancelled();
    warnings.push(warningMessage('Source-environment solution membership for import prerequisites could not be retrieved', error));
    status = 'unavailable';
  }
  return dependencies.map((dependency) => {
    const identity = identities.get(dependency);
    const found = identity && status === 'complete' ? [...(results.get(key(identity.type, identity.id)) ?? [])]
      .sort((left, right) => left.uniqueName.localeCompare(right.uniqueName) || left.solutionId.localeCompare(right.solutionId)) : [];
    const partial = identity && status === 'complete' && unresolvedParents.has(dependency);
    return {
      ...dependency,
      ...(parents.has(dependency) ? { requiredParentId: parents.get(dependency)?.[0] } : {}),
      environmentSolutions: identity ? {
        status: partial ? 'partial' as const : status,
        solutions: found,
      } : { status: 'unsupported' as const, solutions: [] },
    };
  });
}

/** Reads only import prerequisites for the named solution, never the environment-wide runtime graph. */
export async function fetchMissingDependencies(solutionUniqueName: string, warnings: string[]): Promise<MissingDependency[]> {
  if (!solutionUniqueName.trim()) throw new Error('A solution unique name is required to retrieve import dependencies.');
  const literal = encodeURIComponent(solutionUniqueName.replace(/'/g, "''"));
  const rows = await queryDataverse(`RetrieveMissingDependencies(SolutionUniqueName='${literal}')`);
  const labels = new Map<string, Promise<DependencyComponentLabel>>();
  const definitions = new Map<number, Promise<{ table: string; typeName?: string } | undefined>>();
  const solutionAwareSchemaFields: Record<string, string> = {
    connectionreference: 'connectionreferencelogicalname',
    environmentvariabledefinition: 'schemaname',
  };
  const solutionAwareDefinition = (type: number) => {
    const existing = definitions.get(type);
    if (existing) return existing;
    const promise = (async () => {
      const [definition] = await fetchXmlQuery(`<fetch top="1"><entity name="solutioncomponentdefinition">
        <attribute name="primaryentityname" /><attribute name="name" />
        <filter><condition attribute="solutioncomponenttype" operator="eq" value="${type}" /></filter>
      </entity></fetch>`);
      const table = asString(definition?.primaryentityname);
      return table ? { table, typeName: asString(definition?.name) || undefined } : undefined;
    })();
    definitions.set(type, promise);
    return promise;
  };
  const resolve = (type: number, id: string, parentId: string, tableHint = ''): Promise<DependencyComponentLabel> => {
    throwIfDataverseCollectionCancelled();
    const hasParent = !!parentId && parentId !== '00000000-0000-0000-0000-000000000000';
    const key = `${type}|${id.toLowerCase()}|${parentId.toLowerCase()}|${type === 2 && !hasParent ? tableHint.toLowerCase() : ''}`;
    const existing = labels.get(key);
    if (existing) return existing;
    const promise = (async (): Promise<DependencyComponentLabel> => {
      let table: string | undefined;
      try {
        if (type === 1) {
          const metadata = await runDataverseRequest(() => window.dataverseAPI.getEntityMetadata(id, false, ['LogicalName', 'SchemaName', 'DisplayName']));
          if (!metadata.LogicalName) throw new Error('Dataverse did not return the table logical name.');
          return {
            name: metadata.LogicalName, table: metadata.LogicalName,
            schemaName: asString(metadata.SchemaName) || undefined, displayName: getLabel(metadata.DisplayName) || undefined,
          };
        }
        if (type === 2 && hasParent) {
          const parent = await resolve(1, parentId, '');
          throwIfDataverseCollectionCancelled();
          if (!parent.table) return { name: id };
          table = parent.table;
          const parentTable = parent.table;
          const response = await runDataverseRequest(() => window.dataverseAPI.getEntityRelatedMetadata(parentTable, 'Attributes', ['MetadataId', 'LogicalName', 'SchemaName', 'DisplayName']));
          const attribute = response.value.find((item) => referenceId(item.MetadataId) === referenceId(id));
          if (!attribute?.LogicalName) throw new Error('Dataverse did not return the column logical name.');
          return {
            name: asString(attribute.LogicalName), table: parent.table, tableDisplayName: parent.displayName,
            schemaName: asString(attribute.SchemaName) || undefined, displayName: getLabel(attribute.DisplayName) || undefined,
          };
        }
        if (type === 2 && tableHint) {
          // No parent ID supplied: try the dependent component's table, which owns most referenced columns.
          const response = await runDataverseRequest(() => window.dataverseAPI.getEntityRelatedMetadata(tableHint, 'Attributes', ['MetadataId', 'LogicalName', 'SchemaName', 'DisplayName']));
          const attribute = response.value.find((item) => referenceId(item.MetadataId) === referenceId(id));
          if (!attribute?.LogicalName) return { name: id };
          return {
            name: asString(attribute.LogicalName), table: tableHint,
            schemaName: asString(attribute.SchemaName) || undefined, displayName: getLabel(attribute.DisplayName) || undefined,
          };
        }
        if (type === 10) {
          const [relationship] = await queryRelationshipDefinitions([id]);
          if (!relationship) throw new Error('Dataverse did not return the relationship metadata.');
          const related = [relationship.referencingEntity, relationship.referencedEntity].filter(Boolean);
          return {
            name: relationship.name, schemaName: relationship.name,
            table: related[0] || undefined, relatedTables: [...new Set(related)],
          };
        }
        if (type >= 10000) {
          const definition = await solutionAwareDefinition(type);
          if (!definition) throw new Error('Dataverse did not return the solution-aware component table.');
          const metadata = await runDataverseRequest(() => window.dataverseAPI.getEntityMetadata(definition.table, true, ['PrimaryIdAttribute', 'PrimaryNameAttribute', 'DisplayName']));
          const idAttribute = asString(metadata.PrimaryIdAttribute);
          const nameAttribute = asString(metadata.PrimaryNameAttribute);
          const typeName = getLabel(metadata.DisplayName) || definition.typeName;
          if (!idAttribute || !nameAttribute) throw new Error('Dataverse did not return the component table primary ID and name fields.');
          const schemaAttribute = solutionAwareSchemaFields[definition.table.toLowerCase()]
            ?? (['schemaname', 'uniquename', 'connectionreferencelogicalname'].includes(nameAttribute.toLowerCase()) ? nameAttribute : undefined);
          const columns = [...new Set([nameAttribute, ...(schemaAttribute ? [schemaAttribute] : [])])];
          const [record] = await fetchXmlQuery(`<fetch top="1"><entity name="${escapeXml(definition.table)}">
            ${columns.map((column) => `<attribute name="${escapeXml(column)}" />`).join('')}
            <filter><condition attribute="${escapeXml(idAttribute)}" operator="eq" value="${escapeXml(id)}" /></filter>
          </entity></fetch>`);
          const primaryName = asString(record?.[nameAttribute]);
          const schemaName = schemaAttribute ? asString(record?.[schemaAttribute]) : '';
          if (!primaryName && !schemaName) throw new Error('Dataverse did not return the component name.');
          if (schemaAttribute && !schemaName) {
            warnings.push(`Import dependency schema name for ${definition.table} ${id} could not be resolved; the display name is retained.`);
          }
          return {
            name: schemaName || primaryName, typeName,
            ...(schemaName ? { schemaName } : {}),
            ...(primaryName && primaryName !== schemaName ? { displayName: primaryName } : {}),
          };
        }
        if (type === 92) {
          const [step] = await fetchXmlQuery(`<fetch top="1"><entity name="sdkmessageprocessingstep">
            <attribute name="name" />
            <filter><condition attribute="sdkmessageprocessingstepid" operator="eq" value="${escapeXml(id)}" /></filter>
            <link-entity name="sdkmessagefilter" from="sdkmessagefilterid" to="sdkmessagefilterid" link-type="outer" alias="filter">
              <attribute name="primaryobjecttypecode" />
            </link-entity>
          </entity></fetch>`);
          if (!asString(step?.name)) throw new Error('Dataverse did not return the component name.');
          const stepTable = asString(step['filter.primaryobjecttypecode']);
          return { name: asString(step.name), table: stepTable && stepTable !== 'none' ? stepTable : undefined };
        }
        const recordTypes: Record<number, { entity: string; id: string; name: string; table?: string }> = {
          20: { entity: 'role', id: 'roleid', name: 'name' },
          24: { entity: 'systemform', id: 'formid', name: 'name', table: 'objecttypecode' },
          26: { entity: 'savedquery', id: 'savedqueryid', name: 'name', table: 'returnedtypecode' },
          59: { entity: 'savedqueryvisualization', id: 'savedqueryvisualizationid', name: 'name', table: 'primaryentitytypecode' },
          29: { entity: 'workflow', id: 'workflowid', name: 'name', table: 'primaryentity' },
          31: { entity: 'report', id: 'reportid', name: 'name' },
          60: { entity: 'systemform', id: 'formid', name: 'name', table: 'objecttypecode' },
          61: { entity: 'webresource', id: 'webresourceid', name: 'name' },
          80: { entity: 'appmodule', id: 'appmoduleid', name: 'uniquename' },
          90: { entity: 'plugintype', id: 'plugintypeid', name: 'typename' },
          91: { entity: 'pluginassembly', id: 'pluginassemblyid', name: 'name' },
          92: { entity: 'sdkmessageprocessingstep', id: 'sdkmessageprocessingstepid', name: 'name' },
          300: { entity: 'canvasapp', id: 'canvasappid', name: 'name' },
          380: { entity: 'environmentvariabledefinition', id: 'environmentvariabledefinitionid', name: 'schemaname' },
        };
        const recordType = recordTypes[type];
        if (!recordType) {
          const parent = [3, 10, 14].includes(type) && parentId && parentId !== '00000000-0000-0000-0000-000000000000'
            ? await resolve(1, parentId, '') : undefined;
          return { name: id, table: parent?.table };
        }
        const records = await fetchXmlQuery(`<fetch><entity name="${recordType.entity}">
          <attribute name="${recordType.name}" />
          ${recordType.table ? `<attribute name="${recordType.table}" />` : ''}
          <filter><condition attribute="${recordType.id}" operator="eq" value="${escapeXml(id)}" /></filter>
        </entity></fetch>`);
        const record = records[0];
        if (!record || !asString(record[recordType.name])) throw new Error('Dataverse did not return the component name.');
        const name = asString(record[recordType.name]);
        return {
          name, table: recordType.table ? asString(record[recordType.table]) || undefined : undefined,
          schemaName: ['schemaname', 'uniquename', 'connectionreferencelogicalname'].includes(recordType.name) || type === 61 ? name : undefined,
        };
      } catch (error) {
        if (isCollectionCancelledError(error)) throw error;
        warnings.push(warningMessage(`Import dependency label for ${dependencyComponentType(type)} ${id} could not be resolved; the component ID is retained`, error));
        return { name: id, table };
      }
    })();
    labels.set(key, promise);
    return promise;
  };
  const dependencies: MissingDependency[] = [];
  for (const row of rows) {
    const dependentId = referenceId(row.dependentcomponentobjectid);
    const requiredId = referenceId(row.requiredcomponentobjectid);
    const dependentType = asNumber(row.dependentcomponenttype, -1);
    const requiredType = asNumber(row.requiredcomponenttype, -1);
    if (!dependentId || !requiredId || !Number.isInteger(dependentType) || !Number.isInteger(requiredType) || dependentType < 0 || requiredType < 0) {
      throw new Error('Dataverse returned an invalid RetrieveMissingDependencies record; import dependency results are incomplete.');
    }
    const dependent = await resolve(dependentType, dependentId, referenceId(row.dependentcomponentparentid));
    const required = await resolve(requiredType, requiredId, referenceId(row.requiredcomponentparentid), dependent.table);
    dependencies.push({
      dependentName: dependentType === 2 && dependent.table ? `${dependent.table}.${dependent.name}` : dependent.name,
      dependentType: dependent.typeName ?? dependencyComponentType(dependentType), dependentId,
      requiredName: required.name, requiredType: required.typeName ?? dependencyComponentType(requiredType), requiredId,
      requiredComponentType: requiredType,
      ...(required.relatedTables?.length ? { requiredRelatedTables: required.relatedTables } : {}),
      ...(required.schemaName ? { requiredSchemaName: required.schemaName } : {}),
      ...(required.displayName ? { requiredDisplayName: required.displayName } : {}),
      ...(dependent.displayName ? { dependentDisplayName: dependent.displayName } : {}),
      ...([2, 3, 10, 14, 24, 26, 59, 60].includes(requiredType) && required.table ? {
        requiredParent: required.table,
        ...(required.tableDisplayName ? { requiredParentDisplayName: required.tableDisplayName } : {}),
      } : {}),
      ...([2, 3, 10, 14, 24, 26, 59, 60].includes(requiredType) && referenceId(row.requiredcomponentparentid)
        && referenceId(row.requiredcomponentparentid) !== '00000000-0000-0000-0000-000000000000'
        ? { requiredParentId: referenceId(row.requiredcomponentparentid) } : {}),
      tableLogicalNames: dependent.table ? [dependent.table] : [], solutionUniqueName,
    });
  }
  return findDependencySolutions(dependencies, warnings);
}

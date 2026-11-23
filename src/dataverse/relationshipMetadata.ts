import type { EntityRelationship } from '../types/solution';
import { asString, isRecord, queryMetadataCollection, referenceId } from './dataverseClient';

type RelationshipKind = 'OneToMany' | 'ManyToMany';

const fields: Record<RelationshipKind, string> = {
  OneToMany: 'MetadataId,SchemaName,ReferencedEntity,ReferencingEntity,ReferencedAttribute,ReferencingAttribute,CascadeConfiguration',
  ManyToMany: 'MetadataId,SchemaName,Entity1LogicalName,Entity2LogicalName,IntersectEntityName',
};

function mapRelationship(row: Record<string, unknown>, kind: RelationshipKind): EntityRelationship & { metadataId: string } {
  const metadataId = referenceId(row.MetadataId);
  const name = asString(row.SchemaName);
  const referencedEntity = asString(kind === 'OneToMany' ? row.ReferencedEntity : row.Entity1LogicalName);
  const referencingEntity = asString(kind === 'OneToMany' ? row.ReferencingEntity : row.Entity2LogicalName);
  if (!metadataId || !name || !referencedEntity || !referencingEntity) {
    throw new Error('Dataverse returned incomplete relationship metadata.');
  }
  if (kind === 'ManyToMany') {
    return {
      metadataId, name, type: kind, referencedEntity, referencingEntity,
      relationshipDescription: asString(row.IntersectEntityName) || undefined,
    };
  }
  const cascade = isRecord(row.CascadeConfiguration) ? row.CascadeConfiguration : {};
  return {
    metadataId, name, type: kind, referencedEntity, referencingEntity,
    referencingAttribute: asString(row.ReferencingAttribute) || undefined,
    referencedAttribute: asString(row.ReferencedAttribute) || undefined,
    cascadeDelete: asString(cascade.Delete) || undefined,
    cascadeAssign: asString(cascade.Assign) || undefined,
    cascadeReparent: asString(cascade.Reparent) || undefined,
  };
}

/** Queries typed relationship metadata without unsupported record-query options such as $top. */
export async function queryRelationshipDefinitions(ids: string[]): Promise<EntityRelationship[]> {
  const requested = [...new Set(ids.map(referenceId))];
  if (!requested.length) return [];
  if (requested.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))) {
    throw new Error('A relationship metadata ID is not a valid GUID.');
  }
  const relationships = new Map<string, EntityRelationship>();
  const query = async (kind: RelationshipKind, values: string[]) => {
    if (!values.length) return;
    const filter = encodeURIComponent(values.map((id) => `MetadataId eq ${id}`).join(' or '));
    const rows = await queryMetadataCollection(
      `RelationshipDefinitions/Microsoft.Dynamics.CRM.${kind}RelationshipMetadata?$select=${fields[kind]}&$filter=${filter}`,
    );
    const expected = new Set(values);
    for (const row of rows) {
      const relationship = mapRelationship(row, kind);
      const id = relationship.metadataId;
      if (!expected.has(id) || relationships.has(id)) {
        throw new Error('Dataverse returned an unexpected or duplicate relationship metadata ID.');
      }
      relationships.set(id, relationship);
    }
  };
  await query('OneToMany', requested);
  await query('ManyToMany', requested.filter((id) => !relationships.has(id)));
  return [...relationships.values()];
}

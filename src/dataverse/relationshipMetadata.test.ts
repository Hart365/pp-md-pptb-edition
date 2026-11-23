import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryRelationshipDefinitions } from './relationshipMetadata';

const guid = (value: number) => `00000000-0000-0000-0000-${String(value).padStart(12, '0')}`;

describe('relationship metadata queries', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses typed metadata collections for both cardinalities, without $top', async () => {
    const queryData = vi.fn(async (query: string) => {
      if (query.includes('$top=')) throw new Error('The query parameter $top is not supported');
      if (query.includes('OneToManyRelationshipMetadata')) return { value: [{
        MetadataId: guid(1), SchemaName: 'new_case_parent', ReferencedEntity: 'account', ReferencingEntity: 'new_case',
        ReferencingAttribute: 'new_accountid', CascadeConfiguration: { Delete: 'RemoveLink' },
      }] };
      if (query.includes('ManyToManyRelationshipMetadata')) return { value: [{
        MetadataId: guid(2), SchemaName: 'new_case_team', Entity1LogicalName: 'new_case', Entity2LogicalName: 'team',
        IntersectEntityName: 'new_case_team',
      }] };
      throw new Error('Unexpected metadata query');
    });
    vi.stubGlobal('window', { dataverseAPI: { queryData } });
    const result = await queryRelationshipDefinitions([`{${guid(1)}}`, guid(2), guid(1)]);
    expect(result).toEqual([
      expect.objectContaining({ metadataId: guid(1), name: 'new_case_parent', type: 'OneToMany', referencedEntity: 'account', referencingEntity: 'new_case', cascadeDelete: 'RemoveLink' }),
      expect.objectContaining({ metadataId: guid(2), name: 'new_case_team', type: 'ManyToMany', referencedEntity: 'new_case', referencingEntity: 'team', relationshipDescription: 'new_case_team' }),
    ]);
    expect(queryData).toHaveBeenCalledTimes(2);
    expect(queryData.mock.calls[0][0]).toContain(`$filter=${encodeURIComponent(`MetadataId eq ${guid(1)} or MetadataId eq ${guid(2)}`)}`);
    expect(queryData.mock.calls[1][0]).toContain(`$filter=${encodeURIComponent(`MetadataId eq ${guid(2)}`)}`);
    expect(queryData.mock.calls.every(([query]) => !query.includes('$top='))).toBe(true);
  });

  it('rejects malformed or incomplete metadata instead of treating it as documented', async () => {
    const queryData = vi.fn(async () => ({ value: [{ MetadataId: guid(1), SchemaName: 'missing_parent' }] }));
    vi.stubGlobal('window', { dataverseAPI: { queryData } });
    await expect(queryRelationshipDefinitions([guid(1)])).rejects.toThrow('incomplete relationship metadata');
    await expect(queryRelationshipDefinitions(['not-a-guid'])).rejects.toThrow('not a valid GUID');
    expect(queryData).toHaveBeenCalledTimes(1);
    await expect(queryRelationshipDefinitions([])).resolves.toEqual([]);
    expect(queryData).toHaveBeenCalledTimes(1);
  });
});

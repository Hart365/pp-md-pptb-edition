import { describe, expect, it } from 'vitest';
import {
  fillLookupTargetsFromRelationships, parseManifestComponents, parseManifestMissingDependencies, parseSolutionZip,
  parseManifestSolutionDependencies, readLookupTargets, readManifestMissingDependencies, xmlBool,
} from './solutionParser';
import JSZip from 'jszip';
import { AttributeType, type EntityDefinition } from '../types/solution';

describe('readLookupTargets', () => {
  it('reads plain, delimited, nested and array target shapes', () => {
    expect(readLookupTargets('Contact')).toEqual(['contact']);
    expect(readLookupTargets('account, contact')).toEqual(['account', 'contact']);
    expect(readLookupTargets({ Target: ['account', 'contact'] })).toEqual(['account', 'contact']);
    expect(readLookupTargets([{ Target: { '#text': 'systemuser' } }, { Target: 'team' }])).toEqual(['systemuser', 'team']);
    expect(readLookupTargets({ Target: ['contact', 'Contact'] })).toEqual(['contact']);
    expect(readLookupTargets(undefined)).toEqual([]);
  });

  describe('manifest missing dependencies', () => {
    const xml = `<ImportExportXml><SolutionManifest>
      <UniqueName>sample</UniqueName><Version>1</Version>
      <MissingDependencies>
        <MissingDependency>
          <Required type="1" schemaName="account" displayName="Account" />
          <Dependent type="2" schemaName="new_customer" parentSchemaName="new_case" />
        </MissingDependency>
        <MissingDependency>
          <Required type="61" schemaName="new_script.js" />
          <Dependent type="60" displayName="Main form" id="{form-id}" />
        </MissingDependency>
      </MissingDependencies>
    </SolutionManifest></ImportExportXml>`;

    it('preserves declared component types, schema names and owning tables', () => {
      expect(parseManifestMissingDependencies(xml)).toEqual([
        {
          dependentName: 'new_case.new_customer', dependentType: 'Column', requiredName: 'account',
          requiredType: 'Table', tableLogicalNames: ['new_case'], requiredParent: undefined,
          requiredDisplayName: 'Account', requiredSchemaName: 'account',
        },
        {
          dependentName: 'Main form', dependentType: 'Form', requiredName: 'new_script.js',
          requiredType: 'Web Resource', tableLogicalNames: [], requiredParent: undefined,
          requiredSchemaName: 'new_script.js',
          dependentDisplayName: 'Main form', dependentId: '{form-id}',
        },
      ]);
      expect(parseManifestMissingDependencies('<ImportExportXml><SolutionManifest /></ImportExportXml>')).toEqual([]);
    });

    it('reads a singleton and retains unknown component identifiers rather than dropping them', () => {
      expect(parseManifestMissingDependencies(`<ImportExportXml><SolutionManifest><MissingDependencies><MissingDependency>
        <Required type="999" id="{required-id}" />
        <Dependent type="1" schemaName="new_case" />
      </MissingDependency></MissingDependencies></SolutionManifest></ImportExportXml>`)).toEqual([
        expect.objectContaining({ requiredType: 'Component 999', requiredName: '{required-id}', tableLogicalNames: ['new_case'] }),
      ]);
    });

    it('counts malformed entries without discarding valid manifest dependencies', () => {
      const result = readManifestMissingDependencies(`<ImportExportXml><SolutionManifest><MissingDependencies>
        <MissingDependency><Required type="1" schemaName="account" /><Dependent type="2" schemaName="new_parent" parentSchemaName="new_case" /></MissingDependency>
        <MissingDependency><Required type="1" /><Dependent type="2" schemaName="new_child" /></MissingDependency>
      </MissingDependencies></SolutionManifest></ImportExportXml>`);
      expect(result.malformedCount).toBe(1);
      expect(result.dependencies).toHaveLength(1);
      expect(result.dependencies[0]).toMatchObject({
        requiredName: 'account', dependentName: 'new_case.new_parent', tableLogicalNames: ['new_case'],
      });
    });

    it('parses explicit solution prerequisites and reports entries without an owner', () => {
      expect(parseManifestSolutionDependencies(`<ImportExportXml><SolutionManifest><Dependencies>
        <Dependency><Required solution="provider" displayName="Provider" version="2.1.0" isInternal="true" /></Dependency>
        <Dependency><Required version="1.0.0" /></Dependency>
      </Dependencies></SolutionManifest></ImportExportXml>`)).toEqual({
        dependencies: [{
          solutionName: 'provider', displayName: 'Provider', version: '2.1.0',
          versionSource: 'minimum', isInternal: true,
        }],
        malformedCount: 1,
      });
    });

    it('parses manifest root component identities and shell-table behavior', () => {
      expect(parseManifestComponents(`<ImportExportXml><SolutionManifest><RootComponents>
        <RootComponent type="1" schemaName="new_case" id="{table-id}" behavior="2" />
        <RootComponent type="61" schemaName="new_script.js" />
      </RootComponents></SolutionManifest></ImportExportXml>`)).toEqual(expect.arrayContaining([
        expect.objectContaining({
          componentType: 1, componentTypeName: 'Table', objectId: '{table-id}', name: 'new_case',
          rootComponentBehavior: 2,
        }),
        expect.objectContaining({ componentType: 61, componentTypeName: 'Web Resource', name: 'new_script.js' }),
      ]));
    });

    it('decodes supported email-template placeholders without retaining template bodies', async () => {
      const zip = new JSZip();
      zip.file('solution.xml', xml);
      zip.file('customizations.xml', `<ImportExportXml><EmailTemplates><EmailTemplate>
        <Name>Welcome Template</Name><TemplateTypeCode>account</TemplateTypeCode>
        <Subject>&amp;lt;div&amp;gt;{!account:name;}&amp;lt;/div&amp;gt;</Subject>
        <Body>AT&amp;amp;T {!account:telephone1;}</Body>
      </EmailTemplate></EmailTemplates></ImportExportXml>`);
      const parsed = await parseSolutionZip(await zip.generateAsync({ type: 'blob' }));

      expect(parsed.emailTemplates[0].referencedFields).toEqual([
        { entityLogicalName: 'account', attributeLogicalName: 'name' },
        { entityLogicalName: 'account', attributeLogicalName: 'telephone1' },
      ]);
      expect(parsed.emailTemplates[0]).not.toHaveProperty('body');
    });

    it('wires manifest dependencies into the parsed ZIP solution', async () => {
      const zip = new JSZip();
      zip.file('solution.xml', xml);
      const parsed = await parseSolutionZip(await zip.generateAsync({ type: 'blob' }));
      expect(parsed.missingDependencies).toEqual(parseManifestMissingDependencies(xml).map((dependency) => ({
        ...dependency, solutionUniqueName: 'sample',
      })));
    });

    it('stops parsing with an AbortError when the signal is already aborted', async () => {
      const zip = new JSZip();
      zip.file('solution.xml', xml);
      const controller = new AbortController();
      controller.abort();
      await expect(parseSolutionZip(await zip.generateAsync({ type: 'blob' }), undefined, controller.signal))
        .rejects.toMatchObject({ name: 'AbortError' });
    });
  });
});

describe('fillLookupTargetsFromRelationships', () => {
  it('fills missing lookup targets from referencing relationships only', () => {
    const entities = [
      {
        logicalName: 'account',
        name: 'account',
        displayName: 'Account',
        isCustom: false,
        attributes: [
          { name: 'primarycontactid', displayName: 'Primary Contact', type: AttributeType.Lookup, required: false, isCustom: false },
          { name: 'ownerid', displayName: 'Owner', type: AttributeType.Owner, required: false, isCustom: false, lookupTarget: 'systemuser, team' },
          { name: 'name', displayName: 'Name', type: AttributeType.String, required: true, isCustom: false },
        ],
        relationships: [
          { name: 'account_primary_contact', type: 'ManyToOne', referencedEntity: 'contact', referencingEntity: 'account', referencingAttribute: 'primarycontactid' },
          { name: 'account_owner', type: 'ManyToOne', referencedEntity: 'businessunit', referencingEntity: 'account', referencingAttribute: 'ownerid' },
        ],
      },
    ] as unknown as EntityDefinition[];

    fillLookupTargetsFromRelationships(entities);

    expect(entities[0].attributes[0].lookupTarget).toBe('contact');
    expect(entities[0].attributes[1].lookupTarget).toBe('systemuser, team');
    expect(entities[0].attributes[2].lookupTarget).toBeUndefined();
  });
});

describe('xmlBool', () => {
  it('reads 1/0, true/false, attribute and nested Value forms', () => {
    expect(xmlBool({ IsAuditEnabled: '1' }, 'IsAuditEnabled')).toBe(true);
    expect(xmlBool({ ChangeTrackingEnabled: '0' }, 'ChangeTrackingEnabled')).toBe(false);
    expect(xmlBool({ '@_IsActivity': 'true' }, 'IsActivity')).toBe(true);
    expect(xmlBool({ IsAuditEnabled: { '@_Value': 'false' } }, 'IsAuditEnabled')).toBe(false);
    expect(xmlBool({}, 'Missing')).toBeUndefined();
  });
});
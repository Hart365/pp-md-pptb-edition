import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx-js-style';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { AttributeType } from '../types/solution';
import { analyzeInstallation, renderInstallationMarkdown } from '../generator/localDocumentation';
import { buildTableMetadataBlocks, createInstallationGuideWorkbook, createSolutionWorkbook, NOT_AVAILABLE_PREFIX } from './excelExporter';
import { packageExcelWorkbook } from './excelPackage';
import type { ParsedSolution } from '../types/solution';

const solution: ParsedSolution = {
  metadata: { uniqueName: 'sample', displayName: 'Sample', version: '1.0.0.0', publisherName: 'Test', isManaged: false },
  entities: [], optionSets: [], forms: [], views: [], processes: [], apps: [], webResources: [],
  securityRoles: [], fieldSecurityProfiles: [], connectionReferences: [],
  environmentVariables: [{ name: 'Api Url', schemaName: 'sample_ApiUrl', type: 'String', hasCurrentValue: true, defaultValue: 'https://example.test' }],
  emailTemplates: [], reports: [], dashboards: [], pluginAssemblies: [], warnings: [],
  agents: [], aiModels: [], desktopFlows: [], dataflows: [], customApis: [], offlineProfiles: [],
};

describe('Excel solution export', () => {
  it('rejects malformed or nested font children instead of removing fragments to validate them', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Example']]), 'Sheet');
    const data: ArrayBuffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
    const zip = await JSZip.loadAsync(data);
    const styles = await zip.file('xl/styles.xml')!.async('string');
    zip.file('xl/styles.xml', styles.replace(/<font>[\s\S]*?<\/font>/, '<font><name<bad/></font>'));
    await expect(packageExcelWorkbook(workbook, await zip.generateAsync({ type: 'arraybuffer' })))
      .rejects.toThrow('unsupported font definition');
  });

  it('exports the missing-component action table with type and source candidate', async () => {
    const consumer: ParsedSolution = {
      ...solution, missingDependencies: [{
        dependentName: 'App', dependentType: 'App', requiredName: 'Main form', requiredType: 'Form',
        requiredParent: 'sample_case', tableLogicalNames: [],
        environmentSolutions: { status: 'complete', solutions: [{ solutionId: '1', uniqueName: 'provider' }] },
      }],
    };
    const plan = analyzeInstallation([consumer]);
    const workbook = await readWorkbook(createInstallationGuideWorkbook(renderInstallationMarkdown(plan), plan));
    const sheets = workbook.SheetNames.map((name) =>
      XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[name], { header: 1 }));
    expect(sheets.some((rows) => rows.some((row) =>
      row[0] === 'sample' && row[1] === 'sample_case.Main form' && row[2] === 'Form'
      && row[3] === 'Source candidates: provider'))).toBe(true);
  });

  it('creates a non-empty styled workbook blob with an integration sheet', async () => {
    const workbook = await createSolutionWorkbook(solution);
    expect(workbook.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(workbook.size).toBeGreaterThan(100);
  });

  it('exports installation guide sections and Markdown tables into worksheets', async () => {
    const markdown = [
      '# Solution Installation Guide',
      '',
      'Guide introduction.',
      '',
      '## Installation Order',
      '',
      '| Order | Solution | Status |',
      '| --- | --- | --- |',
      '| 1 | Foundation | Ready |',
      '',
      '## Missing Dependencies',
      '',
      '| Component | Action |',
      '| --- | --- |',
      '| sample_column\\|field | Add it to the provider. |',
    ].join('\n');
    const workbook = await readWorkbook(createInstallationGuideWorkbook(markdown));

    expect(workbook.SheetNames).toEqual(['Overview', 'Installation Order', 'Missing Dependencies']);
    expect(XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['Installation Order'], { header: 1 })
      .some((row) => row.includes('Foundation') && row.includes('Ready'))).toBe(true);
    expect(XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['Missing Dependencies'], { header: 1 })
      .some((row) => row.includes('sample_column|field') && row.includes('Add it to the provider.'))).toBe(true);
  });

  it('exports a single ready solution with empty dependency evidence sheets', async () => {
    const only: ParsedSolution = { ...solution, environmentVariables: [], missingDependencies: [] };
    const plan = analyzeInstallation([only]);
    const workbook = await readWorkbook(createInstallationGuideWorkbook(renderInstallationMarkdown(plan, { includeDiagrams: true }), plan));

    expect(XLSX.utils.sheet_to_json(workbook.Sheets['Installation Nodes'], { range: 2 })).toEqual([
      expect.objectContaining({ Solution: 'sample', Status: 'Ready', 'Installation Step': 1, 'Readiness Layer': 0 }),
    ]);
    expect(XLSX.utils.sheet_to_json(workbook.Sheets['Dependency Edges'], { range: 2 })).toEqual([]);
    expect(XLSX.utils.sheet_to_json(workbook.Sheets['Cycle Membership'], { range: 2 })).toEqual([]);
  });

  it('preserves oversized guide table cells in linked, numbered continuation parts', async () => {
    const longText = 'Synthetic dependency evidence. '.repeat(2400);
    const workbook = await readWorkbook(createInstallationGuideWorkbook([
      '# Guide', '## Evidence', '| Component | Details |', '| --- | --- |',
      `| Example | ${longText}End |`, '| Next | Unchanged |',
    ].join('\n')));
    const source = workbook.Sheets.Evidence;
    const rows = XLSX.utils.sheet_to_json<{ Worksheet: string; Cell: string; Part: number; Text: string }>(
      workbook.Sheets['Text Continuations'], { range: 2 },
    );
    expect(rows.map((row) => row.Text).join('')).toBe(`${longText}End`);
    expect(rows.map((row) => row.Part)).toEqual([1, 2, 3]);
    expect(rows.every((row) => row.Worksheet === 'Evidence' && row.Cell === 'B3' && row.Text.length <= 32767)).toBe(true);
    expect(source.B3.v).toBe(rows[0].Text);
    expect(source.B3.c?.[0].t).toContain('Text Continuations');
    expect(source.B3.l?.Target).toBe("#'Text Continuations'!A4");
    expect(workbook.Sheets['Text Continuations'].A4.l?.Target).toBe("#'Evidence'!B3");
    expect(source.A4.v).toBe('Next');
    expect(source.B4.v).toBe('Unchanged');
  });

  it('leaves text at the Excel cell limit unchanged without a continuation sheet', async () => {
    const text = 'x'.repeat(32767);
    const workbook = await readWorkbook(createInstallationGuideWorkbook(`# Guide\n${text}`));
    expect(workbook.SheetNames).toEqual(['Overview']);
    expect(workbook.Sheets.Overview.A2.v).toBe(text);
    expect(workbook.Sheets.Overview.A2.c).toBeUndefined();
  });

  it('preserves Unicode at continuation boundaries and avoids worksheet name collisions', async () => {
    const text = `${'x'.repeat(32766)}\u{1F600}${'y'.repeat(32767)}`;
    const workbook = await readWorkbook(createInstallationGuideWorkbook(`# Guide\n## Text Continuations\n${text}`));
    expect(workbook.SheetNames).toEqual(['Overview', 'Text Continuations', 'Text Continuations (2)']);
    const rows = XLSX.utils.sheet_to_json<{ Text: string }>(workbook.Sheets['Text Continuations (2)'], { range: 2 });
    expect(rows.map((row) => row.Text).join('')).toBe(text);
    expect(rows[0].Text).toHaveLength(32766);
    expect(rows[1].Text.startsWith('\u{1F600}')).toBe(true);
    expect(workbook.Sheets['Text Continuations'].A2.l?.Target).toBe("#'Text Continuations (2)'!A4");
  });

  it('also preserves oversized solution workbook cells', async () => {
    const displayName = 'x'.repeat(32768);
    const workbook = await readWorkbook(createSolutionWorkbook({
      ...solution, metadata: { ...solution.metadata, displayName },
    }));
    const rows = XLSX.utils.sheet_to_json<{ Worksheet: string; Cell: string; Text: string }>(workbook.Sheets['Text Continuations']);
    expect(rows.map((row) => row.Text).join('')).toBe(displayName);
    expect(rows.every((row) => row.Worksheet === 'Overview' && row.Cell === rows[0].Cell)).toBe(true);
    expect(workbook.Sheets.Overview[rows[0].Cell.replace(/^B/, 'A')].v).toBe('Solution');
  });

  it('skips complete Mermaid fences, including headings inside them, without losing following prose', async () => {
    const markdown = [
      '# Guide', '## Evidence', 'Before diagram.', '```mermaid',
      'flowchart LR', '## Not a worksheet', '  a --> b', '```',
      'After diagram.', '~~~~mermaid', 'pie', '  "Hidden": 1', '~~~~',
      '| Evidence | Value |', '| --- | --- |', '| Name | sample_value |',
    ].join('\n');
    const workbook = await readWorkbook(createInstallationGuideWorkbook(markdown));
    const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Evidence, { header: 1 });
    expect(workbook.SheetNames).toEqual(['Overview', 'Evidence']);
    expect(rows.some((row) => row.includes('After diagram.'))).toBe(true);
    expect(rows.some((row) => row.includes('sample_value'))).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/flowchart LR|Not a worksheet|"Hidden"|```mermaid|~~~~mermaid/);
  });

  it('exports structured installation data with distinct cycle, blocker, target and source evidence', async () => {
    const make = (name: string, version = '1.0'): ParsedSolution => ({
      ...solution,
      metadata: { ...solution.metadata, uniqueName: name, displayName: name, version },
      environmentVariables: [], missingDependencies: [],
    });
    const provider = make('provider');
    provider.ownedComponentIds = ['component-id'];
    provider.entities = [{ name: 'new_table', logicalName: 'new_table', isCustom: true, attributes: [], relationships: [] }];
    const consumer = make('consumer');
    consumer.metadata.dependencies = [{ solutionName: 'provider' }, { solutionName: 'msdyn_platform' }];
    consumer.emailTemplates = [{ name: 'Welcome', entityLogicalName: 'new_table' }, { name: 'Review', entityLogicalName: 'new_unknown' }];
    consumer.missingDependencies = [
      { dependentName: 'Form', dependentType: 'Form', requiredName: 'new_script', requiredType: 'Web Resource', requiredId: 'component-id', tableLogicalNames: [] },
      {
        dependentName: 'Form', dependentType: 'Form', requiredName: 'new_missing', requiredType: 'Column',
        requiredParent: 'new_table', requiredId: 'missing-id', tableLogicalNames: [],
        environmentSolutions: { status: 'partial', solutions: [
          { solutionId: 'active', uniqueName: 'Active' },
          { solutionId: 'shell', uniqueName: 'Shell', tableShellOnly: true },
          { solutionId: 'other', uniqueName: 'Other', isManaged: false },
        ] },
      },
    ];
    const first = make('cycleA');
    const second = make('cycleB');
    first.metadata.dependencies = [{ solutionName: 'cycleB' }];
    second.metadata.dependencies = [{ solutionName: 'cycleA' }];
    const downstream = make('downstream');
    downstream.metadata.dependencies = [{ solutionName: 'cycleA' }];
    const variantOne = make('variant');
    const variantTwo = make('variant');
    variantTwo.metadata = { ...variantTwo.metadata, isManaged: true };
    const unavailable = make('unavailable');
    unavailable.missingDependencies = undefined;
    unavailable.missingDependenciesError = 'Raw collection error must not be exported';

    const plan = analyzeInstallation([provider, consumer, first, second, downstream, variantOne, variantTwo, unavailable]);
    const workbook = await readWorkbook(createInstallationGuideWorkbook(renderInstallationMarkdown(plan, { includeDiagrams: true }), plan));
    const names = ['Installation Nodes', 'Dependency Edges', 'Cycle Membership', 'Readiness Data', 'Blocker Details',
      'Dependency Evidence', 'Target Prerequisites', 'Source Membership'];
    names.forEach((name) => expect(workbook.SheetNames).toContain(name));
    const rows = (name: string) => XLSX.utils.sheet_to_json<Record<string, string | number>>(workbook.Sheets[name], { range: 2 });

    const nodes = rows('Installation Nodes');
    expect(nodes.filter((row) => row.Solution === 'variant')).toHaveLength(2);
    expect(new Set(nodes.filter((row) => row.Solution === 'variant').map((row) => row['Solution ID'])).size).toBe(2);
    expect(nodes.find((row) => row.Solution === 'provider')).toMatchObject({ Status: 'Ready', 'Readiness Layer': 0 });
    expect(nodes.find((row) => row.Solution === 'consumer')).toMatchObject({ Status: 'Blocked' });

    expect(rows('Dependency Edges')).toEqual(expect.arrayContaining([
      expect.objectContaining({ 'Provider ID': plan.ids.get(provider), 'Consumer ID': plan.ids.get(consumer), 'Evidence Type': 'Import dependency', 'Component ID': 'component-id' }),
      expect.objectContaining({ 'Provider ID': plan.ids.get(provider), 'Consumer ID': plan.ids.get(consumer), 'Evidence Type': 'Inferred email template reference' }),
    ]));
    expect(rows('Cycle Membership')).toEqual(expect.arrayContaining([
      expect.objectContaining({ Cycle: 'Cycle 1', Role: 'Cycle member', Solution: 'cycleA' }),
      expect.objectContaining({ Cycle: 'Cycle 1', Role: 'Downstream of cycle', Solution: 'downstream' }),
    ]));
    expect(rows('Readiness Data')).toEqual([expect.objectContaining({ Layer: 0, Solution: 'provider', 'Installation Step': 1 })]);
    expect(rows('Blocker Details')).toEqual(expect.arrayContaining([
      expect.objectContaining({ Solution: 'consumer', 'Blocker Type': 'direct', 'Component ID': 'missing-id' }),
      expect.objectContaining({ Solution: 'downstream', 'Blocker Type': 'waiting' }),
    ]));
    expect(rows('Dependency Evidence')).toEqual(expect.arrayContaining([
      expect.objectContaining({ 'Evidence Type': 'Inferred email template reference', Classification: 'Not found; verification only' }),
    ]));
    expect(rows('Target Prerequisites')).toEqual([expect.objectContaining({ Consumer: 'consumer', 'Owner / Application': 'Solution: msdyn_platform' })]);
    expect(rows('Source Membership')).toEqual(expect.arrayContaining([
      expect.objectContaining({ 'Source Solution': 'Active', 'Search Status': 'partial', 'Source Role': 'Source container, not an installation package' }),
      expect.objectContaining({ 'Source Solution': 'Shell', 'Table Shell Only': 'Yes', 'Source Role': 'Table shell only; child components are not implied' }),
      expect.objectContaining({ 'Source Solution': 'Other', 'Source Role': 'Source membership candidate; target availability not verified' }),
    ]));
    const allSheets = JSON.stringify(workbook.Sheets);
    expect(allSheets).not.toContain('flowchart LR');
    expect(allSheets).not.toContain('```mermaid');
    expect(allSheets).not.toContain('Raw collection error must not be exported');
  });

  const withTables: ParsedSolution = {
    ...solution,
    entities: [
      {
        name: 'sample_zebra', logicalName: 'sample_zebra', displayName: 'Zebra', isCustom: true, relationships: [],
        attributes: [
          { name: 'sample_name', displayName: 'Name', type: 'String', required: true, isCustom: true, isPrimaryName: true },
          { name: 'sample_age', displayName: 'Age', type: 'Integer', required: false, isCustom: true },
        ],
      },
      {
        name: 'sample_aardvark', logicalName: 'sample_aardvark', displayName: 'Aardvark', isCustom: true, relationships: [],
        attributes: [{ name: 'sample_title', displayName: 'Title', type: 'String', required: false, isCustom: true }],
      },
    ],
  } as ParsedSolution;

  function columnHeaderIndex(rows: string[][]): number {
    return rows.findIndex((row) => row[0] === 'Display Name' && row[1] === 'Schema Name');
  }

  async function readWorkbook(blob: Blob | Promise<Blob>): Promise<XLSX.WorkBook> {
    return XLSX.read(new Uint8Array(await (await blob).arrayBuffer()), { type: 'array' });
  }

  async function readNativeTables(blob: Blob, name: string) {
    const workbook = await readWorkbook(blob);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const index = workbook.SheetNames.indexOf(name) + 1;
    const parser = new XMLParser({
      ignoreAttributes: false,
      isArray: (tag) => ['Relationship', 'tablePart', 'tableColumn'].includes(tag),
    });
    const sheet = parser.parse(await zip.file(`xl/worksheets/sheet${index}.xml`)!.async('string')).worksheet;
    const parts: { '@_r:id': string }[] = sheet.tableParts?.tablePart ?? [];
    if (!parts.length) return [];
    const relationships: { '@_Id': string; '@_Target': string }[] = parser.parse(
      await zip.file(`xl/worksheets/_rels/sheet${index}.xml.rels`)!.async('string'),
    ).Relationships.Relationship;
    return Promise.all(parts.map(async (part) => {
      const target = relationships.find((entry) => entry['@_Id'] === part['@_r:id'])!['@_Target'];
      expect(target).toMatch(/^\.\.\/tables\/table\d+\.xml$/);
      return parser.parse(await zip.file(`xl/${target.slice(3)}`)!.async('string')).table;
    }));
  }

  it('merges contents into Overview and links every sheet, including continuations, without Markdown navigation', async () => {
    const title = "Provider's very long worksheet title that must be shortened";
    const blob = await createInstallationGuideWorkbook([
      '# Solution Installation Guide', 'Introduction.',
      '## Table of Contents', `- [${title}](#provider)`, '- [Other](#other)',
      `## ${title}`, '| Item | Description |', '| --- | --- |',
      `| One | ${'Evidence '.repeat(5000)} |`, '[Back to Top](#table-of-contents)',
      `## ${title}`, 'Other evidence.', '[Back to Top](#table-of-contents)',
    ].join('\n'));
    const workbook = await readWorkbook(blob);
    expect(workbook.SheetNames).not.toContain('Table of Contents');
    expect(workbook.SheetNames).toContain('Text Continuations');
    expect(new Set(workbook.SheetNames).size).toBe(workbook.SheetNames.length);
    expect(workbook.SheetNames.every((name) => name.length <= 31)).toBe(true);
    const contents = workbook.Sheets.Overview;
    const contentsCells = Object.entries(contents).filter(([ref, cell]) => !ref.startsWith('!') && cell.l);
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      expect(sheet.E1.v).toBe('Back to Contents');
      const returnAddress = sheet.E1.l!.Target.split('!')[1];
      expect(sheet.E1.l!.Target).toBe(`#'Overview'!${returnAddress}`);
      expect(contents[returnAddress].v).toBe('Table of Contents');
      expect(sheet['!merges']).toBeUndefined();
      if (name !== 'Overview') {
        expect(contentsCells.some(([, cell]) => cell.v === name
          && cell.l.Target === `#'${name.replace(/'/g, "''")}'!A1`)).toBe(true);
      }
    }
    expect(JSON.stringify(workbook.Sheets)).not.toContain('Back to Top');
    const tables = await readNativeTables(blob, workbook.SheetNames[1]);
    expect(tables).toHaveLength(1);
    expect(tables[0]['@_ref']).toBe('A2:B3');
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const sheetXml = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(sheetXml).toContain('ySplit="2"');
    expect(sheetXml).toContain('state="frozen"');
    expect(await zip.file('xl/styles.xml')!.async('string')).toContain('wrapText="true"');
  });

  it('writes real, uniquely named Excel Tables with accessible column headers and independent filters', async () => {
    const blob = await createInstallationGuideWorkbook([
      '# Guide', '## A-B',
      '| Name | name | |', '| --- | --- | --- |', '| One | Two | Three |',
      '', '### More data', '| Item | Count |', '| --- | --- |', '| Four | 4 |',
      '## A B', '| Key | Value |', '| --- | --- |', '| A & B | <example> |',
      '## Empty', '| Item | Count |', '| --- | --- |',
    ].join('\n'));
    const first = await readNativeTables(blob, 'A-B');
    expect(first.map((table) => table['@_ref'])).toEqual(['A2:C3', 'A6:B7']);
    expect(first[0].tableColumns.tableColumn.map((column: { '@_name': string }) => column['@_name']))
      .toEqual(['Name', 'name 2', 'Column 3']);
    expect(first[0].autoFilter['@_ref']).toBe('A2:C3');
    const second = await readNativeTables(blob, 'A B');
    const names = [...first, ...second].map((table) => table['@_name']);
    expect(names.every((name) => /^table_[A-Za-z0-9_]+$/.test(name))).toBe(true);
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
    expect(await readNativeTables(blob, 'Empty')).toEqual([]);
    const workbook = await readWorkbook(blob);
    expect(workbook.Sheets['A-B'].B2.v).toBe('name 2');
    expect(workbook.Sheets['A B'].A3.v).toBe('A & B');
    expect(workbook.Sheets['A B'].B3.v).toBe('<example>');
  });

  it('exports dashboard figures and native charts with data references, cached values, labels and text alternatives', async () => {
    const provider: ParsedSolution = { ...solution, missingDependencies: [] };
    const consumer: ParsedSolution = {
      ...solution, metadata: { ...solution.metadata, uniqueName: 'consumer', dependencies: [{ solutionName: 'sample' }] },
      missingDependencies: [],
    };
    const blocked: ParsedSolution = {
      ...solution, metadata: { ...solution.metadata, uniqueName: 'blocked', dependencies: [{ solutionName: 'unselected' }] },
      missingDependencies: [],
    };
    const plan = analyzeInstallation([provider, consumer, blocked]);
    const blob = await createInstallationGuideWorkbook(renderInstallationMarkdown(plan), plan);
    const workbook = await readWorkbook(blob);
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets.Dashboard, { header: 1 });
    expect(rows.map((row) => row.slice(0, 2))).toEqual(expect.arrayContaining([
      ['Selected solutions', 3], ['Ready solutions', 2], ['Blocked solutions', 1],
      ['Dependency evidence edges', 1], ['Unique provider-consumer pairs', 1],
      ['Layer 0', 1], ['Layer 1', 1], ['Direct issues to resolve', 1],
    ]));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const parser = new XMLParser({ ignoreAttributes: false });
    const chartPaths = Object.keys(zip.files).filter((path) => /^xl\/charts\/chart\d+\.xml$/.test(path));
    expect(chartPaths).toHaveLength(4);
    for (const path of chartPaths) {
      const xml = await zip.file(path)!.async('string');
      const chart = parser.parse(xml)['c:chartSpace']['c:chart'];
      const series = chart['c:plotArea']['c:barChart']['c:ser'];
      const nameReference = series['c:tx']['c:strRef'];
      expect(nameReference['c:f']).toMatch(/^'Dashboard'!\$B\$\d+$/);
      const headerAddress = String(nameReference['c:f']).split('!')[1].replace(/\$/g, '');
      expect(nameReference['c:strCache']['c:pt']['c:v']).toBe(workbook.Sheets.Dashboard[headerAddress].v);
      expect(String(nameReference['c:strCache']['c:pt']['c:v'])).not.toMatch(/^Series\s*\d+$/i);
      expect(chart['c:plotArea']['c:catAx']['c:title']['c:tx']['c:rich']['a:p']['a:r']['a:t']).toBeTruthy();
      expect(chart['c:plotArea']['c:valAx']['c:title']['c:tx']['c:rich']['a:p']['a:r']['a:t']).toBe(workbook.Sheets.Dashboard[headerAddress].v);
      for (const axis of ['c:catAx', 'c:valAx']) {
        expect(chart['c:plotArea'][axis]['c:delete']['@_val']).toBe('0');
        expect(chart['c:plotArea'][axis]['c:tickLblPos']['@_val']).toBe('nextTo');
      }
      const title = chart['c:title']['c:tx']['c:rich']['a:p']['a:r']['a:t'];
      expect(chart['c:plotArea']['c:barChart']['c:barDir']['@_val']).toBe(title === 'Ready solutions by dependency depth' ? 'col' : 'bar');
      expect(series['c:cat']['c:strRef']['c:f']).toMatch(/^'Dashboard'!\$A\$\d+:\$A\$\d+$/);
      expect(series['c:val']['c:numRef']['c:f']).toMatch(/^'Dashboard'!\$B\$\d+:\$B\$\d+$/);
      expect(chart['c:plotArea']['c:barChart']['c:dLbls']['c:showVal']['@_val']).toBe('1');
      expect(chart['c:plotArea']['c:barChart']['c:dLbls']['c:showSerName']['@_val']).toBe('0');
      const formula = String(series['c:val']['c:numRef']['c:f']);
      const range = XLSX.utils.decode_range(formula.split('!')[1].replace(/\$/g, ''));
      const values = Array.from({ length: range.e.r - range.s.r + 1 }, (_, index) =>
        workbook.Sheets.Dashboard[XLSX.utils.encode_cell({ r: range.s.r + index, c: range.s.c })].v);
      const points = series['c:val']['c:numRef']['c:numCache']['c:pt'];
      expect((Array.isArray(points) ? points : [points]).map((point) => point['c:v'])).toEqual(values);
    }
    const drawingPath = Object.keys(zip.files).find((path) => /^xl\/drawings\/drawing\d+\.xml$/.test(path))!;
    const drawing = await zip.file(drawingPath)!.async('string');
    expect(drawing.match(/descr="/g)).toHaveLength(4);
    expect(drawing).toContain('Data table: &apos;Dashboard&apos;!');
    expect(drawing).toContain('Ready after target checks: 2; Blocked: 1');
    expect(drawing).toContain('Target compatibility and availability still require verification.');
    expect(await readNativeTables(blob, 'Dashboard')).toHaveLength(6);
    const actions = rows.filter((row) => row.length === 4 && row[1] !== 'Count' && typeof row[1] === 'number');
    for (const action of actions) {
      const rowIndex = rows.indexOf(action) + 1;
      expect(workbook.Sheets.Dashboard[`D${rowIndex}`].l?.Target).toBe(`#'${action[3]}'!A1`);
      expect(String(action[2]).length).toBeGreaterThan(0);
    }
    expect(rows).toContainEqual(['sample v1.0.0.0', 1, 'No selected prerequisites; verify target requirements.', 'Readiness Data']);
    expect(rows).toContainEqual(['consumer v1.0.0.0', 2, 'sample', 'Readiness Data']);
    const dashboardXml = await zip.file(`xl/worksheets/sheet${workbook.SheetNames.indexOf('Dashboard') + 1}.xml`)!.async('string');
    expect(dashboardXml.indexOf('<drawing ')).toBeLessThan(dashboardXml.indexOf('<tableParts '));
    const contentTypes = await zip.file('[Content_Types].xml')!.async('string');
    expect(contentTypes).toContain('application/vnd.openxmlformats-officedocument.drawingml.chart+xml');
  });

  it('bounds dashboard charts without losing the complete layer and prerequisite tables', async () => {
    const selected = Array.from({ length: 14 }, (_, index): ParsedSolution => ({
      ...solution, missingDependencies: [],
      metadata: {
        ...solution.metadata, uniqueName: `solution${index}`,
        dependencies: index ? [{ solutionName: `solution${index - 1}` }] : [],
      },
    }));
    const plan = analyzeInstallation(selected);
    const blob = await createInstallationGuideWorkbook(renderInstallationMarkdown(plan), plan);
    const workbook = await readWorkbook(blob);
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets.Dashboard, { header: 1 });
    expect(rows).toContainEqual(['Layer 13', 1]);
    expect(rows.filter((row) => /^solution\d+ v/.test(String(row[0])) && row.length === 2)).toHaveLength(13);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const parser = new XMLParser({ ignoreAttributes: false });
    const paths = Object.keys(zip.files).filter((path) => /^xl\/charts\/chart\d+\.xml$/.test(path));
    const charts = await Promise.all(paths.map(async (path) => parser.parse(await zip.file(path)!.async('string'))['c:chartSpace']['c:chart']));
    const capped = charts.filter((chart) => String(chart['c:title']['c:tx']['c:rich']['a:p']['a:r']['a:t']).includes('(first '));
    expect(capped.map((chart) => chart['c:plotArea']['c:barChart']['c:ser']['c:cat']['c:strRef']['c:strCache']['c:ptCount']['@_val']))
      .toEqual(['12', '10']);
  });

  it('links dashboard actions to structured data when narrative worksheet names collide', async () => {
    const plan = analyzeInstallation([{ ...solution, missingDependencies: [] }]);
    const blob = await createInstallationGuideWorkbook('# Guide\n\n## Readiness Data\n\nNarrative section.', plan);
    const workbook = await readWorkbook(blob);
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets.Dashboard, { header: 1 });
    const index = rows.findIndex((row) => row[0] === 'Ready solutions');
    const target = workbook.Sheets.Dashboard[`D${index + 1}`].l!.Target;
    expect(target).not.toBe("#'Readiness Data'!A1");
    const sheetName = target.slice(2, target.lastIndexOf("'"));
    expect(workbook.Sheets[sheetName].A3.v).toBe('Layer');
    expect(workbook.Sheets[sheetName].D4.v).toBe('sample');
  });

  it('keeps empty and fully blocked dashboards explicit without fabricating a readiness layer', async () => {
    const blocked: ParsedSolution = {
      ...solution, metadata: { ...solution.metadata, dependencies: [{ solutionName: 'missing' }] }, missingDependencies: [],
    };
    for (const selected of [[], [blocked]]) {
      const plan = analyzeInstallation(selected);
      const blob = await createInstallationGuideWorkbook(renderInstallationMarkdown(plan), plan);
      const workbook = await readWorkbook(blob);
      const rows = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets.Dashboard, { header: 1 });
      const pairs = rows.map((row) => row.slice(0, 2));
      expect(pairs).toContainEqual(['Selected solutions', selected.length]);
      expect(pairs).toContainEqual(['Ready solutions', 0]);
      expect(pairs).toContainEqual(['Blocked solutions', selected.length]);
      expect(rows).toContainEqual([selected.length ? 'No safe import steps. Resolve blockers and regenerate.' : 'No solutions selected.']);
      expect(rows.some((row) => row[0] === 'Layer 0')).toBe(false);
      const zip = await JSZip.loadAsync(await blob.arrayBuffer());
      expect(Object.keys(zip.files).filter((path) => /^xl\/charts\/chart\d+\.xml$/.test(path))).toHaveLength(selected.length ? 2 : 0);
    }
  });

  it('saves WCAG AA text contrast, underlined navigation and high-contrast chart marks', async () => {
    const plan = analyzeInstallation([{ ...solution, missingDependencies: [] }]);
    const blob = await createInstallationGuideWorkbook(renderInstallationMarkdown(plan), plan);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const parser = new XMLParser({ ignoreAttributes: false });
    const styles = parser.parse(await zip.file('xl/styles.xml')!.async('string')).styleSheet;
    const luminance = (argb: string): number => {
      const rgb = argb.slice(-6);
      const channels = [0, 2, 4].map((offset) => {
        const value = parseInt(rgb.slice(offset, offset + 2), 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const contrast = (foreground: string, background: string): number => {
      const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
      return (values[0] + 0.05) / (values[1] + 0.05);
    };
    for (const style of styles.cellXfs.xf) {
      const font = styles.fonts.font[Number(style['@_fontId'])];
      const fill = styles.fills.fill[Number(style['@_fillId'])].patternFill;
      expect(contrast(font.color?.['@_rgb'] ?? '000000', fill.fgColor?.['@_rgb'] ?? 'FFFFFF')).toBeGreaterThanOrEqual(4.5);
    }
    const workbook = await readWorkbook(blob);
    for (const [index] of workbook.SheetNames.entries()) {
      const sheet = parser.parse(await zip.file(`xl/worksheets/sheet${index + 1}.xml`)!.async('string')).worksheet;
      const firstRow = Array.isArray(sheet.sheetData.row) ? sheet.sheetData.row[0] : sheet.sheetData.row;
      const cell = firstRow.c.find((cell: { '@_r': string }) => cell['@_r'] === 'E1');
      const font = styles.fonts.font[Number(styles.cellXfs.xf[Number(cell['@_s'])]['@_fontId'])];
      expect(font).toHaveProperty('u');
    }
    for (const path of Object.keys(zip.files).filter((path) => /^xl\/charts\/chart\d+\.xml$/.test(path))) {
      const chartSpace = parser.parse(await zip.file(path)!.async('string'))['c:chartSpace'];
      const mark = chartSpace['c:chart']['c:plotArea']['c:barChart']['c:ser']['c:spPr']['a:solidFill']['a:srgbClr']['@_val'];
      const background = chartSpace['c:spPr']['a:solidFill']['a:srgbClr']['@_val'];
      expect(contrast(mark, background)).toBeGreaterThanOrEqual(3);
    }
  });

  it('exports global choice options and component inventory without collection errors', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook({
      ...solution,
      optionSets: [{ name: 'new_status', displayName: 'Status', metadataId: 'choice-id', isGlobal: true, options: [{ value: 0, label: 'Inactive' }] }],
      solutionComponents: [{ componentType: 432, componentTypeName: 'Entity Image Configuration', name: 'Account', objectId: 'image-id', entityLogicalName: 'entityimageconfig', properties: [{ name: 'Primary Image Column', value: 'entityimage' }] }],
      unmappedComponents: [{ componentType: 999, componentTypeName: 'Unavailable Type', objectId: 'missing-id', error: 'Access denied' }],
      warnings: ['Parse failed for an optional component'],
      environmentVariables: [{ name: 'API', schemaName: 'new_API', type: 'String', currentValue: 'DO_NOT_RENDER_CURRENT_VALUE' }],
    }));
    expect(workbook.SheetNames).toContain('Global Option Sets');
    expect(workbook.SheetNames).toContain('Solution Components');
    const choices = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['Global Option Sets'], { header: 1 });
    expect(choices.some((row) => row.includes('new_status') && row.includes('Inactive') && row.includes('choice-id'))).toBe(true);
    const components = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['Solution Components'], { header: 1 });
    expect(components.some((row) => row.includes('Entity Image Configuration') && row.includes('entityimage'))).toBe(true);
    expect(components.some((row) => row.includes('Unavailable Type') && row.includes('missing-id'))).toBe(true);
    expect(JSON.stringify(workbook.Sheets)).not.toContain('Access denied');
    expect(JSON.stringify(workbook.Sheets)).not.toContain('Parse failed for an optional component');
    const integration = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Integration, { header: 1 });
    expect(integration.some((row) => row.includes('new_API') && row.includes('Unknown'))).toBe(true);
    expect(JSON.stringify(workbook.Sheets)).not.toContain('DO_NOT_RENDER_CURRENT_VALUE');
  });

  it('creates one worksheet per table instead of a consolidated Columns sheet', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook(withTables));
    expect(workbook.SheetNames).toContain('Tables');
    expect(workbook.SheetNames).not.toContain('Columns');
    expect(workbook.SheetNames).toContain('Aardvark');
    expect(workbook.SheetNames).toContain('Zebra');

    const zebraRows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Zebra, { header: 1 }).filter((row) => row.length > 0);
    expect(zebraRows[0][0]).toBe('Table Name(s)');
    expect(zebraRows[0][1]).toBe('Zebra (sample_zebra)');
    const header = columnHeaderIndex(zebraRows);
    expect(header).toBeGreaterThan(0);
    expect(zebraRows.slice(header + 1).map((row) => row[0])).toEqual(['Age', 'Name']);
    expect(zebraRows.slice(header + 1).map((row) => row[1])).toEqual(['sample_age', 'sample_name']);
  });

  it('adds a back-to-Tables link beside the table heading', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook(withTables));
    const back = workbook.Sheets.Zebra.E1;
    expect(back.v).toContain('Back to Tables');
    expect(String(workbook.Sheets.Zebra.B1?.v ?? '')).not.toContain('Back to Tables');
    expect(back.l?.Target).toBe("#'Tables'!A1");
  });

  it('populates lookup targets and option sets and word-wraps Description columns', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook({
      ...withTables,
      entities: [{
        name: 'sample_case', logicalName: 'sample_case', displayName: 'Case', isCustom: true, relationships: [],
        description: 'A long description',
        attributes: [
          { name: 'sample_contactid', displayName: 'Contact', type: 'Lookup', required: false, isCustom: true, lookupTarget: 'contact' },
          { name: 'sample_status', displayName: 'Status', type: 'Picklist', required: false, isCustom: true, optionSetName: 'sample_status' },
          { name: 'sample_local', displayName: 'Local', type: 'Picklist', required: false, isCustom: true, options: [{ value: 1, label: 'One' }], description: 'Wrapped text' },
        ],
      }],
    } as ParsedSolution));
    const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Case, { header: 1 }).filter((row) => row.length > 0);
    const byName = new Map(rows.slice(columnHeaderIndex(rows) + 1).map((row) => [row[1], row]));
    expect(byName.get('sample_contactid')?.[6]).toBe('contact');
    expect(byName.get('sample_status')?.[7]).toBe('sample_status');
    expect(byName.get('sample_local')?.[7]).toBe('Local: One (1)');

    const raw = await createSolutionWorkbook({ ...withTables } as ParsedSolution);
    const styled = XLSX.read(new Uint8Array(await raw.arrayBuffer()), { type: 'array', cellStyles: true });
    expect(styled.Sheets.Tables['!cols']?.[2]?.wch ?? styled.Sheets.Tables['!cols']?.[2]?.width).toBeGreaterThan(40);
  });

  it('sorts the Tables sheet and links display names to the table worksheets', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook(withTables));
    const tables = workbook.Sheets.Tables;
    expect(tables.A2.v).toBe('Aardvark');
    expect(tables.A3.v).toBe('Zebra');
    expect(tables.A2.l?.Target).toContain('Aardvark');
    expect(tables.A3.l?.Target).toContain('Zebra');
  });

  it('adds document header information above the Overview summary when provided', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook(withTables, {
      client: 'Contoso', project: 'Apollo', contract: '', sow: '', sprint: '', releaseDate: '',
    }));
    const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Overview, { header: 1, blankrows: true });
    expect(rows[0][0]).toBe('Document Information');
    expect(rows.some((row) => row[0] === 'Client' && row[1] === 'Contoso')).toBe(true);
    expect(rows.some((row) => row[0] === 'Property' && row[1] === 'Value')).toBe(true);
  });

  it('omits the document information block when no header information is set', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook(withTables));
    const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Overview, { header: 1 });
    expect(rows[0]).toEqual(['Property', 'Value']);
  });

  it('renders all table metadata in horizontal sections above the columns', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook(withTables));
    const sheet = workbook.Sheets.Zebra;
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, blankrows: true });
    const header = columnHeaderIndex(rows);
    expect(header).toBe(10);
    expect([sheet.A3.v, sheet.E3.v, sheet.G3.v, sheet.I3.v]).toEqual([
      'General', 'Data and tracking', 'Make this table an option when', 'Rows in this table',
    ]);
    expect(sheet.A5.v).toBe('Schema name');
    expect(sheet.B5.v).toBe('sample_zebra');
    expect(sheet.C4.v).toBe('Total columns');
    expect(sheet.D4.v).toBe('2');
    expect(sheet.K7.v).toBe("When rows are created or assigned, move them to the owner's default queue");
    expect(sheet.L7.v).toContain(NOT_AVAILABLE_PREFIX);
    const metadata = buildTableMetadataBlocks(withTables.entities[0]);
    const actualPairs = rows.slice(3, header - 1).flatMap((row) =>
      Array.from({ length: 6 }, (_, pair) => row.slice(pair * 2, pair * 2 + 2)).filter(([label]) => label));
    expect(actualPairs).toHaveLength(metadata.flatMap((block) => block.items).length);
    expect(actualPairs).toEqual(expect.arrayContaining(metadata.flatMap((block) => block.items)));
    expect(sheet['!merges']?.map((range) => XLSX.utils.encode_range(range))).toEqual(['B1:D1', 'A3:D3', 'E3:F3', 'G3:H3', 'I3:L3']);
    expect(sheet['!autofilter']).toBeUndefined();
    expect(rows.slice(header + 1).map((row) => row[0])).toEqual(['Age', 'Name']);
  });

  it('matches the screenshot header colours, fonts and thin grey cell borders in the saved workbook', async () => {
    const blob = await createSolutionWorkbook(withTables);
    const data = new Uint8Array(await blob.arrayBuffer());
    const workbook = XLSX.read(data, { type: 'array', cellStyles: true });
    const sheet = workbook.Sheets.Zebra;
    expect(sheet.A1.s.fgColor.rgb).toBe('252835');
    expect(sheet.B1.s.fgColor.rgb).toBe('FFFFFF');
    expect(sheet.A3.s.fgColor.rgb).toBe('D6DCE4');
    expect(sheet.E3.s.fgColor.rgb).toBe('D6DCE4');
    expect(sheet.G3.s.fgColor.rgb).toBe('252835');
    expect(sheet.I3.s.fgColor.rgb).toBe('252835');
    expect(sheet.A4.s.fgColor.rgb).toBe('D6DCE4');
    expect(sheet.B4.s.fgColor.rgb).toBe('FFFFFF');
    expect(sheet.D6.s.fgColor.rgb).toBe('FEF3C7');
    expect(sheet.E1.l?.Target).toBe("#'Tables'!A1");

    const archive = await JSZip.loadAsync(data);
    const parser = new XMLParser({ ignoreAttributes: false });
    const stylesFile = archive.file('xl/styles.xml');
    const sheetFile = archive.file(`xl/worksheets/sheet${workbook.SheetNames.indexOf('Zebra') + 1}.xml`);
    expect(stylesFile).not.toBeNull();
    expect(sheetFile).not.toBeNull();
    const styles = parser.parse(await stylesFile!.async('string')).styleSheet;
    const savedSheet = parser.parse(await sheetFile!.async('string')).worksheet;
    const cells = savedSheet.sheetData.row.flatMap((row: { c: { '@_r': string; '@_s': string }[] }) => row.c);
    for (const address of ['A1', 'B1', 'C1', 'D1', 'A3', 'B3', 'D3', 'E3', 'G3', 'H3', 'I3', 'L3', 'A4', 'B4', 'D6']) {
      const cell = cells.find((item: { '@_r': string }) => item['@_r'] === address);
      expect(cell, address).toBeDefined();
      const style = styles.cellXfs.xf[Number(cell['@_s'])];
      const border = styles.borders.border[Number(style['@_borderId'])];
      for (const side of ['top', 'bottom', 'left', 'right']) {
        expect(border[side], `${address} ${side}`).toEqual({
          '@_style': 'thin', color: { '@_rgb': 'FF808080' },
        });
      }
      const font = styles.fonts.font[Number(style['@_fontId'])];
      expect(font.name['@_val']).toBe('Calibri');
      expect(font.color['@_rgb']).toBe(['A1', 'G3', 'H3', 'I3', 'L3'].includes(address)
        ? 'FFFFFFFF' : address === 'D6' ? 'FF92400E' : 'FF000000');
      expect(style.alignment['@_wrapText']).toBe('true');
    }
  });

  it('keeps long descriptions and unavailable explanations wrapped and highlighted', async () => {
    const description = 'First line\n' + 'A detailed table description. '.repeat(16).trim();
    const blob = await createSolutionWorkbook({
      ...withTables,
      entities: [{ ...withTables.entities[0], metadataSource: 'local', description }],
    });
    const workbook = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: 'array', cellStyles: true });
    const sheet = workbook.Sheets.Zebra;
    expect(sheet.B8.v).toBe(description);
    expect(sheet.D6.v).toContain('analyse the solution in Dataverse Connected mode');
    expect(sheet.D6.s.fgColor.rgb).toBe('FEF3C7');
    expect(sheet['!cols']).toHaveLength(12);
    expect(sheet['!rows']?.[7]?.hpt).toBeGreaterThan(300);
    expect(sheet['!rows']?.[5]?.hpt).toBeGreaterThan(45);
  });

  it('adds table-specific dependency tables after exactly one blank row without changing column sorting or filters', async () => {
    const source: ParsedSolution = {
      ...withTables,
      entities: withTables.entities.map((entity) => entity.logicalName === 'sample_zebra' ? {
        ...entity,
        attributes: [...entity.attributes, {
          name: 'sample_customer', displayName: 'Customer', type: AttributeType.Lookup,
          isCustom: true, required: false, lookupTarget: 'account',
        }],
      } : entity),
      missingDependencies: [{
        dependentName: 'Aardvark form', dependentType: 'Form', requiredName: 'other_script',
        requiredType: 'Web Resource', tableLogicalNames: ['sample_aardvark'],
      }, {
        dependentName: 'sample_zebra.sample_customer', dependentType: 'Column', requiredName: 'account',
        requiredType: 'Table', tableLogicalNames: ['sample_zebra'],
      }, {
        dependentName: 'Other solution field', dependentType: 'Column', requiredName: 'unrelated_requirement',
        requiredType: 'Table', tableLogicalNames: ['sample_zebra'], solutionUniqueName: 'other_solution',
      }],
    };
    const blob = await createSolutionWorkbook(source, undefined, { generateMissingDependencies: true });
    const workbook = await readWorkbook(blob);
    const zebra = workbook.Sheets.Zebra;
    const rows = XLSX.utils.sheet_to_json<string[]>(zebra, { header: 1, blankrows: true });
    const header = columnHeaderIndex(rows);
    const dependencyTitle = rows.findIndex((row) => row[0] === 'Import Dependencies');
    expect(dependencyTitle).toBe(header + source.entities[0].attributes.length + 2);
    expect(rows[dependencyTitle - 1] ?? []).toEqual([]);
    expect(rows.slice(header + 1, dependencyTitle - 1).map((row) => row[0])).toEqual(['Age', 'Customer', 'Name']);
    expect(rows[dependencyTitle + 2]).toEqual(['Dependent Item', 'Item Type', 'Required Component', 'Required Type', 'Solution', 'Status', 'Detail']);
    expect(rows[dependencyTitle + 3]).toEqual([
      'sample_zebra.sample_customer', 'Column', 'account', 'Table', 'sample', 'Standard platform component',
      '–: Standard Dataverse component present in every environment.',
    ]);
    expect(rows.flat().join(' ')).not.toContain('other_script');
    expect(rows.flat().join(' ')).not.toContain('unrelated_requirement');
    const nativeTables = await readNativeTables(blob, 'Zebra');
    expect(nativeTables).toHaveLength(2);
    expect(nativeTables[0].autoFilter['@_ref']).toBe('A11:I14');
    expect(nativeTables[1].tableColumns.tableColumn.map((column: { '@_name': string }) => column['@_name']))
      .toEqual(expect.arrayContaining(['Status', 'Detail']));
    expect(zebra.E1.l?.Target).toBe("#'Tables'!A1");
    const aardvarkRows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Aardvark, { header: 1 });
    expect(aardvarkRows).toContainEqual([
      'Aardvark form', 'Form', 'other_script', 'Web Resource', 'sample', 'Missing',
      expect.stringContaining('Not found'),
    ]);
    expect(aardvarkRows.flat()).not.toContain('account');
    expect(XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Tables, { header: 1 }).flat()).not.toContain('Import Dependencies');
  });

  it('omits dependency tables by default and provides an explicit empty result when enabled for a table with no columns', async () => {
    const source: ParsedSolution = {
      ...withTables, entities: [{ ...withTables.entities[0], attributes: [] }], missingDependencies: [],
    };
    const disabled = await readWorkbook(createSolutionWorkbook(source));
    expect(XLSX.utils.sheet_to_json<string[]>(disabled.Sheets.Zebra, { header: 1 }).flat()).not.toContain('Import Dependencies');
    const enabled = await readWorkbook(createSolutionWorkbook(source, undefined, { generateMissingDependencies: true }));
    const rows = XLSX.utils.sheet_to_json<string[]>(enabled.Sheets.Zebra, { header: 1, blankrows: true });
    const header = columnHeaderIndex(rows);
    expect(rows[header + 1] ?? []).toEqual([]);
    expect(rows[header + 2][0]).toBe('Import Dependencies');
    expect(rows[header + 5][0]).toContain('No import prerequisites were declared for this table');
    expect(enabled.Sheets.Zebra['!autofilter']).toBeUndefined();
  });

  it('shows collection failures instead of claiming an empty import dependency result', async () => {
    const workbook = await readWorkbook(createSolutionWorkbook({
      ...withTables, missingDependenciesError: 'Solution dependency request was denied.',
    }, undefined, { generateMissingDependencies: true }));
    const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Zebra, { header: 1 });
    expect(rows.flat().join(' ')).not.toContain('Solution dependency request was denied.');
    expect(rows.flat().join(' ')).toContain('Dependency information is unavailable or incomplete.');
    expect(rows.flat().join(' ')).not.toContain('No missing installation/import prerequisites');
  });
});

describe('buildTableMetadataBlocks', () => {
  const base = { name: 'x_t', logicalName: 'x_t', displayName: 'T', isCustom: true, relationships: [], attributes: [] };
  const value = (blocks: ReturnType<typeof buildTableMetadataBlocks>, label: string) =>
    blocks.flatMap((block) => block.items).find(([key]) => key === label)?.[1];

  it('explains Dataverse-only fields for local metadata', () => {
    const blocks = buildTableMetadataBlocks({ ...base, metadataSource: 'local', ownershipType: 'User', isAuditEnabled: true } as never);
    expect(value(blocks, 'Record ownership')).toBe('User or team');
    expect(value(blocks, 'Audit changes to its data')).toBe('Yes');
    const notes = value(blocks, 'Enable attachments (including notes and files)');
    expect(notes?.startsWith(NOT_AVAILABLE_PREFIX)).toBe(true);
    expect(notes).toContain('Dataverse Connected');
  });

  it('uses a Dataverse reason when a connected field is missing', () => {
    const blocks = buildTableMetadataBlocks({ ...base, metadataSource: 'dataverse', hasNotes: false } as never);
    expect(value(blocks, 'Enable attachments (including notes and files)')).toBe('No');
    expect(value(blocks, 'Audit changes to its data')).toContain('not returned by Dataverse');
  });
});

describe('Excel Environment Appendix sheet', () => {
  const readSheetNames = async (blob: Blob | Promise<Blob>) => XLSX.read(new Uint8Array(await (await blob).arrayBuffer()), { type: 'array' });

  it('adds a sectioned Environment sheet only when the solution carries an appendix', async () => {
    expect((await readSheetNames(createSolutionWorkbook(solution))).SheetNames).not.toContain('Environment');

    const workbook = await readSheetNames(createSolutionWorkbook({
      ...solution,
      environmentAppendix: {
        collectedAt: '2025-01-01T00:00:00.000Z',
        identity: [
          { name: 'Tenant ID', value: 'tenant-1' }, { name: 'Organization Name', value: 'Contoso' },
          { name: 'Environment ID', value: 'env-1' }, { name: 'Organization ID', value: 'org-1' },
        ],
        settingGroups: [{ title: 'Auditing', settings: [{ name: 'Auditing Enabled', value: 'Yes' }] }],
        powerPlatformSettings: [],
        languages: [],
        currencies: [],
        counts: [
          { category: 'People and Security', label: 'Teams', value: 50000, isLowerBound: true },
          { category: 'Data Model', label: 'Tables', value: 10, note: 'Count collection issue', custom: { value: 3, unclassified: 2, note: 'Classification issue' } },
        ],
        solutions: [],
        publishers: [],
        businessUnits: [{ name: 'Contoso', isDisabled: false }],
        applicationPackages: [],
        warnings: ['Environment collection issue'],
        powerPlatformStatus: 'Platform collection issue',
      },
    }));
    expect(workbook.SheetNames).toContain('Environment');
    const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets.Environment, { header: 1 }).map((row) => row.map(String));
    const flattened = rows.map((row) => row.slice(0, 3).join('|'));
    expect(flattened).toContain('Identity|Environment ID|env-1');
    expect(flattened).toContain('Settings: Auditing|Auditing Enabled|Yes');
    expect(flattened).toContain('Counts: People and Security|Teams|At least 50,000');
    expect(flattened).toContain('Business Units|Contoso|Enabled');
    expect(rows[0]).toEqual(['Section', 'Item', 'Value', 'Custom (confirmed)', 'Unclassified', 'Details']);
    expect(rows.find((row) => row[0] === 'Counts: Data Model')).toEqual(['Counts: Data Model', 'Tables', '10', '3', '2', '']);
    expect(rows.filter((row) => row[0] === 'Identity').map((row) => row[1])).toEqual([
      'Environment ID', 'Organisation ID', 'Organisation Name', 'Tenant ID',
    ]);
    expect(JSON.stringify(rows)).not.toContain('collection issue');
    expect(JSON.stringify(rows)).not.toContain('Classification issue');
  });
});

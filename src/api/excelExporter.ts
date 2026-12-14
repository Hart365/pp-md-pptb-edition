import * as XLSX from 'xlsx-js-style';
import type { ParsedSolution, EntityDefinition, EnvironmentAppendix } from '../types/solution';
import type { DocumentContext } from '../generator/markdownGenerator';
import { buildTableMetadataBlocks, NOT_AVAILABLE_PREFIX, type MetadataBlock } from '../generator/tableMetadata';
import { MISSING_DEPENDENCIES_NOTE } from '../generator/missingDependencies';
import {
  DEPENDENCY_STATUS_LABELS, describeDependencyLocations, describeDependent, describeRequired,
  isSourceContainer, requiredComponentIdentity,
} from '../generator/dependencyAnalysis';
import { resolveSolutionDependencies } from '../generator/localDocumentation';
import type { InstallationAnalysis } from '../generator/installationAnalysis';
import { compareEnvironmentLabels, formatEnvironmentCount, sortEnvironmentAppendix } from '../utils/environmentAppendix';
import { packageExcelWorkbook, registerExcelTable, registerWorkbookChart, type WorkbookChart } from './excelPackage';

export interface ExcelExportOptions {
  generateMissingDependencies?: boolean;
  dependencyContext?: ParsedSolution[];
}

type CellValue = string | number;

interface SheetLink {
  /** Zero-based column index within each data row that carries the link. */
  column: number;
  /** Target worksheet name for each data row (same order as rows). */
  targets: string[];
}

interface SheetDefinition {
  name: string;
  headers: string[];
  rows: CellValue[][];
  link?: SheetLink;
  /** Optional key/value block rendered above the main table. */
  preamble?: { title: string; rows: CellValue[][] };
  /** Optional heading row with a "back" link to another worksheet. */
  title?: { text: string; backLinkSheet?: string };
  /** Optional property sections (label/value pairs) rendered between the title and the main table. */
  metadataBlocks?: MetadataBlock[];
  dependencies?: { headers: string[]; rows: CellValue[][]; notice?: string };
}

/** Zero-based column index used for the "Back to ..." link on titled worksheets (column E). */
const BACK_LINK_COLUMN = 4;

export { NOT_AVAILABLE_PREFIX, buildTableMetadataBlocks };

const metadataBorder = {
  top: { style: 'thin', color: { rgb: '808080' } },
  bottom: { style: 'thin', color: { rgb: '808080' } },
  left: { style: 'thin', color: { rgb: '808080' } },
  right: { style: 'thin', color: { rgb: '808080' } },
};

const metadataHeadingStyle = {
  fill: { fgColor: { rgb: '252835' } },
  font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: 'FFFFFF' } },
  alignment: { vertical: 'center', wrapText: true },
  border: metadataBorder,
};

const metadataLabelStyle = {
  fill: { fgColor: { rgb: 'D6DCE4' } },
  font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: '000000' } },
  alignment: { vertical: 'top', wrapText: true },
  border: metadataBorder,
};

const metadataValueStyle = {
  fill: { fgColor: { rgb: 'FFFFFF' } },
  font: { name: 'Calibri', sz: 11, color: { rgb: '000000' } },
  alignment: { vertical: 'top', wrapText: true },
  border: metadataBorder,
};

const metadataUnavailableStyle = {
  fill: { fgColor: { rgb: 'FEF3C7' } },
  font: { name: 'Calibri', sz: 11, italic: true, color: { rgb: '92400E' } },
  alignment: { vertical: 'top', wrapText: true },
  border: metadataBorder,
};

const backButtonStyle = {
  fill: { fgColor: { rgb: 'DBEAFE' } },
  font: { bold: true, color: { rgb: '1D4ED8' }, underline: true },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: {
    top: { style: 'thin', color: { rgb: '93C5FD' } },
    bottom: { style: 'thin', color: { rgb: '93C5FD' } },
    left: { style: 'thin', color: { rgb: '93C5FD' } },
    right: { style: 'thin', color: { rgb: '93C5FD' } },
  },
};

const sheetTitleStyle = {
  ...metadataHeadingStyle,
  font: { ...metadataHeadingStyle.font, sz: 14 },
};

const tableNameStyle = {
  ...metadataValueStyle,
  font: { ...metadataValueStyle.font, bold: true, sz: 14 },
  alignment: { vertical: 'center', wrapText: true },
};

const wrapStyle = { alignment: { wrapText: true, vertical: 'top' } };

const DESCRIPTION_COLUMN_WIDTH = 60;

function isDescriptionHeader(header: string): boolean {
  return header.trim().toLowerCase() === 'description';
}

const linkStyle = {
  font: { color: { rgb: '1D4ED8' }, underline: true },
};

const sectionTitleStyle = {
  font: { bold: true, sz: 12, color: { rgb: '1E3A8A' } },
};

const MAX_SHEET_NAME_LENGTH = 31;

function compareFirstColumn(a: CellValue[], b: CellValue[]): number {
  const left = a[0];
  const right = b[0];
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return text(left).localeCompare(text(right), undefined, { sensitivity: 'base', numeric: true });
}

/** Sorts rows on the first column, keeping any per-row link targets aligned. */
function sortDefinition(definition: SheetDefinition): SheetDefinition {
  const indexed = definition.rows.map((row, index) => ({ row, target: definition.link?.targets[index] }));
  indexed.sort((x, y) => compareFirstColumn(x.row, y.row)
    || (definition.name === 'Environment' ? compareEnvironmentLabels(text(x.row[1]), text(y.row[1])) : 0));
  return {
    ...definition,
    rows: indexed.map((entry) => entry.row),
    link: definition.link
      ? { column: definition.link.column, targets: indexed.map((entry) => entry.target ?? '') }
      : undefined,
  };
}

/** Produces a valid, unique Excel worksheet name (max 31 chars, no []:*?/\ ). */
function uniqueSheetName(raw: string, used: Set<string>): string {
  let base = raw.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '');
  if (!base || base.toLowerCase() === 'history') base = base ? `${base} Table` : 'Table';
  base = base.slice(0, MAX_SHEET_NAME_LENGTH).trim();

  let candidate = base;
  let counter = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    candidate = `${base.slice(0, MAX_SHEET_NAME_LENGTH - suffix.length).trim()}${suffix}`;
    counter += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function entityDisplayName(entity: EntityDefinition): string {
  return text(entity.displayName).trim() || entity.logicalName;
}

function hasDocumentContext(context: DocumentContext | undefined): context is DocumentContext {
  if (!context) return false;
  return Object.values(context).some((value) => typeof value === 'string' && value.trim().length > 0);
}

function documentContextRows(context: DocumentContext): CellValue[][] {
  return [
    ['Client', context.client],
    ['Contract', context.contract],
    ['Contract ID/SoW', context.sow],
    ['Project', context.project],
    ['Sprint', context.sprint],
    ['Release Date', context.releaseDate],
  ]
    .map(([label, value]) => [label, text(value).trim()])
    .filter(([, value]) => value.length > 0);
}

const headerStyle = {
  fill: { fgColor: { rgb: '1D4ED8' } },
  font: { bold: true, color: { rgb: 'FFFFFF' } },
  alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
  border: { bottom: { style: 'medium', color: { rgb: '93C5FD' } } },
};

function text(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  return String(value);
}

function internalLink(sheetName: string, address = 'A1'): string {
  return `#'${sheetName.replace(/'/g, "''")}'!${address}`;
}

function titleRowValues(title: NonNullable<SheetDefinition['title']>): CellValue[] {
  if (!title.backLinkSheet) return [title.text];
  const row: CellValue[] = Array.from({ length: BACK_LINK_COLUMN + 1 }, () => '');
  row[0] = 'Table Name(s)';
  row[1] = title.text;
  row[BACK_LINK_COLUMN] = `← Back to ${title.backLinkSheet}`;
  return row;
}

function makeSheet(definition: SheetDefinition): XLSX.WorkSheet {
  const aoa: CellValue[][] = [];
  const titleRow = definition.title ? titleRowValues(definition.title) : [];
  if (definition.title) {
    aoa.push(titleRow);
    aoa.push([]);
  }
  const metadataCells: { row: number; column: number; span: number; kind: 'heading' | 'label' | 'value' }[] = [];
  const metadataStartRow = aoa.length;
  let metadataColumnCount = 0;
  (definition.metadataBlocks ?? []).forEach((block) => {
    const pairs = Math.max(1, Math.ceil(block.items.length / 6));
    const rowsPerPair = Math.ceil(block.items.length / pairs);
    const column = metadataColumnCount;
    metadataColumnCount += pairs * 2;
    aoa[metadataStartRow] ??= [];
    aoa[metadataStartRow][column] = block.heading;
    metadataCells.push({ row: metadataStartRow, column, span: pairs * 2, kind: 'heading' });
    block.items.forEach(([label, value], index) => {
      const row = metadataStartRow + 1 + index % rowsPerPair;
      const labelColumn = column + Math.floor(index / rowsPerPair) * 2;
      aoa[row] ??= [];
      aoa[row][labelColumn] = label;
      aoa[row][labelColumn + 1] = value;
      metadataCells.push(
        { row, column: labelColumn, span: 1, kind: 'label' },
        { row, column: labelColumn + 1, span: 1, kind: 'value' },
      );
    });
  });
  if (metadataCells.length > 0) aoa.push([]);
  const titleRows = aoa.length;
  const hasPreamble = Boolean(definition.preamble && definition.preamble.rows.length > 0);
  if (definition.preamble && hasPreamble) {
    aoa.push([definition.preamble.title]);
    aoa.push(...definition.preamble.rows);
    aoa.push([]);
  }
  const headerRow = aoa.length;
  aoa.push(definition.headers, ...definition.rows);
  let dependencyTitleRow = -1;
  if (definition.dependencies) {
    aoa.push([]);
    dependencyTitleRow = aoa.length;
    aoa.push(['Import Dependencies'], [
      MISSING_DEPENDENCIES_NOTE,
    ], definition.dependencies.headers);
    aoa.push(...(definition.dependencies.rows.length > 0
      ? definition.dependencies.rows
      : [[definition.dependencies.notice ? 'Dependency information is unavailable or incomplete.'
        : 'No import prerequisites were declared for this table.']]));
  }

  const sheet = XLSX.utils.aoa_to_sheet(aoa);

  if (definition.title) {
    const titleCell = sheet[XLSX.utils.encode_cell({ r: 0, c: 0 })];
    if (titleCell) titleCell.s = sheetTitleStyle;
    if (definition.title.backLinkSheet) {
      for (let column = 1; column < BACK_LINK_COLUMN; column += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: 0, c: column })];
        if (cell) cell.s = tableNameStyle;
      }
      sheet['!merges'] = [{ s: { r: 0, c: 1 }, e: { r: 0, c: BACK_LINK_COLUMN - 1 } }];
      const backCell = sheet[XLSX.utils.encode_cell({ r: 0, c: BACK_LINK_COLUMN })];
      if (backCell) {
        backCell.l = { Target: internalLink(definition.title.backLinkSheet), Tooltip: `Return to the ${definition.title.backLinkSheet} worksheet` };
        backCell.s = backButtonStyle;
      }
    }
    sheet['!rows'] = [{ hpt: 24 }];
  }

  if (metadataCells.length > 0) {
    const merges: XLSX.Range[] = sheet['!merges'] ?? [];
    metadataCells.forEach(({ row, column, span, kind }) => {
      if (kind === 'heading') {
        for (let c = column; c < column + span; c += 1) {
          const ref = XLSX.utils.encode_cell({ r: row, c });
          sheet[ref] = sheet[ref] ?? { t: 's', v: '' };
          const heading = text(aoa[row][column]);
          sheet[ref].s = heading === 'General' || heading === 'Data and tracking'
            ? metadataLabelStyle : metadataHeadingStyle;
        }
        merges.push({ s: { r: row, c: column }, e: { r: row, c: column + span - 1 } });
        return;
      }
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
      if (cell) {
        cell.s = kind === 'label' ? metadataLabelStyle
          : text(cell.v).startsWith(NOT_AVAILABLE_PREFIX) ? metadataUnavailableStyle : metadataValueStyle;
      }
    });
    sheet['!merges'] = merges;
  }

  if (hasPreamble) {
    const titleCell = sheet[XLSX.utils.encode_cell({ r: titleRows, c: 0 })];
    if (titleCell) titleCell.s = sectionTitleStyle;
    for (let r = titleRows + 1; r < headerRow - 1; r += 1) {
      const labelCell = sheet[XLSX.utils.encode_cell({ r, c: 0 })];
      if (labelCell) labelCell.s = { font: { bold: true } };
    }
  }

  definition.headers.forEach((header, column) => {
    if (!isDescriptionHeader(header)) return;
    definition.rows.forEach((_, index) => {
      const cell = sheet[XLSX.utils.encode_cell({ r: headerRow + 1 + index, c: column })];
      if (cell) cell.s = { ...(cell.s ?? {}), ...wrapStyle };
    });
  });

  definition.headers.forEach((_, column) => {
    const headerCell = sheet[XLSX.utils.encode_cell({ r: headerRow, c: column })];
    if (headerCell) headerCell.s = headerStyle;
  });

  if (definition.link) {
    const { column, targets } = definition.link;
    targets.forEach((target, index) => {
      if (!target) return;
      const cell = sheet[XLSX.utils.encode_cell({ r: headerRow + 1 + index, c: column })];
      if (!cell) return;
      cell.l = { Target: internalLink(target), Tooltip: `Go to ${target}` };
      cell.s = linkStyle;
    });
  }

  const allRows = [titleRow, ...(definition.preamble?.rows ?? []), ...definition.rows];
  const columnCount = Math.max(definition.headers.length, metadataColumnCount);
  const columns = Array.from({ length: columnCount }, (_, index) => {
    const header = definition.headers[index] ?? '';
    if (isDescriptionHeader(header)) return { wch: DESCRIPTION_COLUMN_WIDTH };
    const longest = Math.max(header.length, ...allRows.map((row) => text(row[index]).length));
    const minimum = index < metadataColumnCount ? (index % 2 === 0 ? 28 : 24) : 12;
    return { wch: Math.min(Math.max(longest + 2, minimum), 48) };
  });
  sheet['!cols'] = columns;

  // Explicit heights keep wrapped metadata readable in viewers that do not auto-fit rows.
  const rowHeights: XLSX.RowInfo[] = sheet['!rows'] ?? [];
  metadataCells.forEach(({ row, column, span, kind }) => {
    const width = columns.slice(column, column + span).reduce((sum, item) => sum + item.wch, 0) - 2;
    const value = text(sheet[XLSX.utils.encode_cell({ r: row, c: column })]?.v);
    const lines = value.split(/\r\n|\r|\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / width)), 0);
    const height = Math.max(kind === 'heading' ? 24 : 20, lines * 15 + 4);
    rowHeights[row] = { hpt: Math.max(rowHeights[row]?.hpt ?? 0, height) };
  });
  if (metadataCells.length > 0) sheet['!rows'] = rowHeights;
  if (definition.dependencies) {
    const lastColumn = definition.headers.length - 1;
    const merges: XLSX.Range[] = sheet['!merges'] ?? [];
    for (const row of [dependencyTitleRow, dependencyTitleRow + 1]) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: 0 })];
      cell.s = row === dependencyTitleRow ? sectionTitleStyle : wrapStyle;
      merges.push({ s: { r: row, c: 0 }, e: { r: row, c: lastColumn } });
      const width = columns.slice(0, lastColumn + 1).reduce((sum, item) => sum + item.wch, 0) - 2;
      const lines = text(cell.v).split(/\r\n|\r|\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / width)), 0);
      rowHeights[row] = { hpt: Math.max(24, lines * 15 + 4) };
    }
    definition.dependencies.headers.forEach((_, column) => {
      sheet[XLSX.utils.encode_cell({ r: dependencyTitleRow + 2, c: column })].s = headerStyle;
    });
    const rows = definition.dependencies.rows.length > 0 ? definition.dependencies.rows : [aoa[dependencyTitleRow + 3]];
    rows.forEach((values, index) => {
      const row = dependencyTitleRow + 3 + index;
      let lines = 1;
      values.forEach((value, column) => {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
        cell.s = metadataValueStyle;
        lines = Math.max(lines, ...text(value).split(/\r\n|\r|\n/).map((line) => Math.ceil(line.length / (columns[column].wch - 2))));
      });
      rowHeights[row] = { hpt: lines * 15 + 4 };
    });
    if (definition.dependencies.rows.length === 0) {
      merges.push({ s: { r: dependencyTitleRow + 3, c: 0 }, e: { r: dependencyTitleRow + 3, c: lastColumn } });
      rowHeights[dependencyTitleRow + 3] = { hpt: 24 };
    }
    sheet['!merges'] = merges;
    sheet['!rows'] = rowHeights;
  }

  const tableRange = {
    s: { r: headerRow, c: 0 },
    e: { r: headerRow + definition.rows.length, c: Math.max(definition.headers.length - 1, 0) },
  };
  registerExcelTable(sheet, tableRange);
  if (definition.dependencies?.rows.length) {
    registerExcelTable(sheet, {
      s: { r: dependencyTitleRow + 2, c: 0 },
      e: { r: dependencyTitleRow + 2 + definition.dependencies.rows.length, c: definition.dependencies.headers.length - 1 },
    });
  }
  sheet['!freeze'] = { xSplit: 0, ySplit: headerRow + 1 };
  return sheet;
}

const COLUMN_HEADERS = ['Display Name', 'Schema Name', 'Type', 'Required', 'Custom', 'Primary Name', 'Lookup Target', 'Option Set', 'Description'];

function optionSetSummary(attribute: EntityDefinition['attributes'][number]): string {
  if (attribute.optionSetName) return attribute.optionSetName;
  if (!attribute.options || attribute.options.length === 0) return '';
  return `Local: ${attribute.options.map((option) => `${option.label} (${option.value})`).join(', ')}`;
}

/**
 * Flattens the appendix into Section/Item/Value/Custom (confirmed)/Unclassified/Details rows. Only the consolidated
 * "All Selected Solutions" result carries an appendix, so other workbooks omit this sheet.
 */
function environmentAppendixRows(source: EnvironmentAppendix | undefined): CellValue[][] {
  if (!source) return [];
  const appendix = sortEnvironmentAppendix(source);
  const countValue = (count: EnvironmentAppendix['counts'][number]) => (count.value === undefined
    ? 'Unavailable'
    : count.isLowerBound ? formatEnvironmentCount(count.value, true) : count.value);
  const rows: CellValue[][] = [
    ['Collection', 'Collected At', appendix.collectedAt, ''],
    ...appendix.identity.map((setting) => ['Identity', setting.name, setting.value, '']),
    ...appendix.settingGroups.flatMap((group) => group.settings.map((setting) => [`Settings: ${group.title}`, setting.name, setting.value, ''])),
    ...appendix.powerPlatformSettings.map((setting) => ['Power Platform Settings', setting.name, setting.value, '']),
    ...appendix.languages.map((language) => ['Languages', language.name, language.lcid, language.isBaseLanguage ? 'Base language' : '']),
    ...appendix.currencies.map((currency) => ['Currencies', currency.name, currency.isoCode,
      [currency.isBaseCurrency ? 'Base currency' : '', currency.isActive ? 'Active' : 'Inactive', currency.exchangeRate === undefined ? '' : `Rate ${currency.exchangeRate}`].filter(Boolean).join('; ')]),
    ...appendix.solutions.map((item) => ['Installed Solutions', item.displayName, item.version,
      [item.uniqueName, item.isManaged ? 'Managed' : 'Unmanaged', text(item.publisherName)].filter(Boolean).join('; ')]),
    ...appendix.applicationPackages.map((item) => ['Application Packages', item.name, text(item.version),
      [text(item.uniqueName), text(item.state), text(item.publisherName)].filter(Boolean).join('; ')]),
    ...appendix.publishers.map((item) => ['Publishers', item.displayName, item.uniqueName, text(item.customizationPrefix)]),
    ...appendix.businessUnits.map((unit) => ['Business Units', unit.name, unit.isDisabled ? 'Disabled' : 'Enabled', text(unit.parentName)]),
  ];
  return [
    ...rows.map(([section, item, value, details]) => [section, item, value, '', '', details]),
    ...appendix.counts.map((count) => [
      `Counts: ${count.category}`, count.label, countValue(count),
      count.custom ? count.custom.value ?? 'Unavailable' : 'Not applicable',
      count.custom ? count.custom.unclassified ?? 'Unavailable' : 'Not applicable',
      '',
    ]),
  ];
}

function buildSheets(solution: ParsedSolution, documentContext: DocumentContext | undefined, options: ExcelExportOptions): SheetDefinition[] {
  const usedNames = new Set(
    ['Overview', 'Tables', 'Relationships', 'Processes', 'Apps', 'Integration', 'Security', 'Automation', 'Global Option Sets', 'Solution Components', 'Environment']
      .map((name) => name.toLowerCase()),
  );

  const tableSheets = [...solution.entities]
    .sort((a, b) => entityDisplayName(a).localeCompare(entityDisplayName(b), undefined, { sensitivity: 'base', numeric: true }))
    .map((entity) => ({ entity, sheetName: uniqueSheetName(entityDisplayName(entity), usedNames) }));
  const sheetNameByEntity = new Map(tableSheets.map(({ entity, sheetName }) => [entity, sheetName]));

  const sheets: SheetDefinition[] = [
    {
      name: 'Overview',
      headers: ['Property', 'Value'],
      preamble: hasDocumentContext(documentContext)
        ? { title: 'Document Information', rows: documentContextRows(documentContext) }
        : undefined,
      rows: [
        ['Solution', solution.metadata.displayName],
        ['Unique Name', solution.metadata.uniqueName],
        ['Version', solution.metadata.version],
        ['Publisher', solution.metadata.publisherName],
        ['Managed', solution.metadata.isManaged ? 'Yes' : 'No'],
        ['Tables', solution.entities.length],
        ['Global Option Sets', solution.optionSets.length],
        ['Additional Solution Components', solution.solutionComponents?.length ?? 0],
        ['Processes', solution.processes.length],
        ['Apps', solution.apps.length],
        ['Environment Variables', solution.environmentVariables.length],
        ['Connection References', solution.connectionReferences.length],
      ],
    },
    {
      name: 'Tables',
      headers: ['Display Name', 'Table', 'Description', 'Custom', 'Ownership', 'Primary Attribute', 'Columns', 'Relationships'],
      rows: solution.entities.map((entity) => [
        entityDisplayName(entity),
        entity.logicalName,
        text(entity.description),
        entity.isCustom ? 'Yes' : 'No',
        text(entity.ownershipType),
        text(entity.primaryAttributeName),
        entity.attributes.length,
        entity.relationships.length,
      ]),
      link: { column: 0, targets: solution.entities.map((entity) => sheetNameByEntity.get(entity) ?? '') },
    },
  ];

  const supportingSheets: SheetDefinition[] = [
    {
      name: 'Global Option Sets',
      headers: ['Schema Name', 'Display Name', 'Metadata ID', 'Description', 'Option Label', 'Option Value', 'Colour', 'Option Description'],
      rows: solution.optionSets.flatMap((choice) => choice.options.length > 0
        ? choice.options.map((option) => [choice.name, text(choice.displayName), text(choice.metadataId), text(choice.description), option.label, option.value, text(option.color), text(option.description)])
        : [[choice.name, text(choice.displayName), text(choice.metadataId), text(choice.description), '', '', '', '']]),
    },
    {
      name: 'Solution Components',
      headers: ['Type', 'Type Code', 'Name', 'Object ID', 'Table', 'Property', 'Value'],
      rows: [
        ...(solution.solutionComponents ?? []).flatMap((component) => (component.properties.length > 0 ? component.properties : [{ name: '', value: '' }])
          .map((property) => [component.componentTypeName, component.componentType, component.name, component.objectId, text(component.entityLogicalName), property.name, property.value])),
        ...(solution.unmappedComponents ?? []).map((component) => [text(component.componentTypeName) || 'Unknown', component.componentType, '', component.objectId, '', '', '']),
      ],
    },
    {
      name: 'Relationships',
      headers: ['Name', 'Type', 'Referenced Table', 'Referencing Table', 'Referencing Column', 'Referenced Column', 'Delete', 'Assign', 'Reparent'],
      rows: solution.entities.flatMap((entity) => entity.relationships.map((relationship) => [
        relationship.name,
        relationship.type,
        relationship.referencedEntity,
        relationship.referencingEntity,
        text(relationship.referencingAttribute),
        text(relationship.referencedAttribute),
        text(relationship.cascadeDelete),
        text(relationship.cascadeAssign),
        text(relationship.cascadeReparent),
      ])),
    },
    {
      name: 'Processes',
      headers: ['Name', 'Display Name', 'Category', 'Primary Table', 'Status', 'Trigger', 'Connectors', 'Environment Variables'],
      rows: solution.processes.map((process) => [
        process.name,
        text(process.displayName),
        process.category,
        text(process.primaryEntity),
        process.isActivated ? 'Activated' : 'Draft/Unknown',
        text(process.flowTrigger || process.triggerType),
        (process.flowConnectors ?? []).join(', '),
        (process.flowEnvironmentVariables ?? []).join(', '),
      ]),
    },
    {
      name: 'Apps',
      headers: ['Name', 'Display Name', 'Type', 'Tables', 'Sitemap Areas', 'Connectors', 'Enabled'],
      rows: solution.apps.map((app) => [
        app.uniqueName || app.name,
        text(app.displayName),
        app.appType,
        (app.entities ?? []).join(', '),
        (app.sitemapAreas ?? []).join(', '),
        (app.connectors ?? []).join(', '),
        app.isEnabled === false ? 'No' : 'Yes',
      ]),
    },
    {
      name: 'Integration',
      headers: ['Kind', 'Name', 'Display Name', 'Type', 'Connector', 'Has Current Value', 'Default Value'],
      rows: [
        ...solution.connectionReferences.map((reference) => ['Connection Reference', reference.name, text(reference.displayName), '', text(reference.connectorDisplayName || reference.connectorId), '', '']),
        ...solution.environmentVariables.map((variable) => ['Environment Variable', variable.schemaName, text(variable.displayName), text(variable.type), '', variable.hasCurrentValue === undefined ? 'Unknown' : variable.hasCurrentValue ? 'Yes' : 'No', text(variable.defaultValue)]),
      ],
    },
    {
      name: 'Security',
      headers: ['Role/Profile', 'Kind', 'Privilege or Attribute', 'Depth/Permission'],
      rows: [
        ...solution.securityRoles.flatMap((role) => role.privileges.map((privilege) => [role.name, 'Role', privilege.privilegeName, privilege.depth])),
        ...solution.fieldSecurityProfiles.flatMap((profile) => profile.permissions.map((permission) => [profile.name, 'Field Security Profile', permission.attributeName, `Read:${permission.canRead ? 'Y' : 'N'} Update:${permission.canUpdate ? 'Y' : 'N'} Create:${permission.canCreate ? 'Y' : 'N'}`])),
      ],
    },
    {
      name: 'Automation',
      headers: ['Kind', 'Name', 'Display Name', 'Description', 'Source', 'State/Mode'],
      rows: [
        ...solution.agents.map((item) => ['Agent', item.name, text(item.displayName), text(item.description), item.sourcePath, text(item.agentType)]),
        ...solution.aiModels.map((item) => ['AI Model', item.name, text(item.displayName), text(item.description), item.sourcePath, text(item.provider)]),
        ...solution.desktopFlows.map((item) => ['Desktop Flow', item.name, text(item.displayName), text(item.description), item.sourcePath, item.isEnabled ? 'Enabled' : 'Disabled']),
        ...solution.dataflows.map((item) => ['Dataflow', item.name, text(item.displayName), text(item.description), item.sourcePath, text(item.refreshMode)]),
        ...solution.customApis.map((item) => ['Custom API', item.name, text(item.displayName), text(item.description), item.sourcePath, item.isFunction ? 'Function' : 'Action']),
        ...solution.offlineProfiles.map((item) => ['Offline Profile', item.name, text(item.displayName), text(item.description), item.sourcePath, text(item.profileType)]),
      ],
    },
    {
      name: 'Environment',
      headers: ['Section', 'Item', 'Value', 'Custom (confirmed)', 'Unclassified', 'Details'],
      rows: environmentAppendixRows(solution.environmentAppendix),
    },
  ];

  const dependencies = options.generateMissingDependencies
    ? resolveSolutionDependencies(solution, options.dependencyContext)
    : [];
  const perTableSheets: SheetDefinition[] = tableSheets.map(({ entity, sheetName }) => ({
    name: sheetName,
    title: { text: `${entityDisplayName(entity)} (${entity.logicalName})`, backLinkSheet: 'Tables' },
    metadataBlocks: buildTableMetadataBlocks(entity),
    dependencies: options.generateMissingDependencies ? {
      notice: solution.missingDependenciesError
        || (solution.missingDependencies === undefined ? 'Import dependencies have not been collected for this solution.' : undefined),
      headers: ['Dependent Item', 'Item Type', 'Required Component', 'Required Type', 'Solution', 'Status', 'Detail'],
      rows: dependencies.filter(({ dependency }) => dependency.tableLogicalNames.some((name) => name.toLowerCase() === entity.logicalName.toLowerCase()))
        .map((resolution) => {
          const provider = resolution.providers.map((item) => item.metadata.uniqueName).join(', ') || resolution.owner || '–';
          return [
            resolution.dependency.dependentName,
            resolution.dependency.dependentType,
            describeRequired(resolution.dependency).replace(/^[^:]+: /, ''),
            resolution.dependency.requiredType,
            resolution.consumer,
            DEPENDENCY_STATUS_LABELS[resolution.status],
            `${provider}: ${resolution.reason}`,
          ];
        }),
    } : undefined,
    headers: COLUMN_HEADERS,
    rows: entity.attributes.map((attribute) => [
      text(attribute.displayName).trim() || attribute.name,
      attribute.name,
      attribute.type,
      attribute.required ? 'Yes' : 'No',
      attribute.isCustom ? 'Yes' : 'No',
      attribute.isPrimaryName ? 'Yes' : 'No',
      text(attribute.lookupTarget),
      optionSetSummary(attribute),
      text(attribute.description),
    ]),
  }));

  // Per-table tabs go last so the summary sheets stay together at the front of the workbook.
  return [
    ...sheets.filter((sheet) => sheet.rows.length > 0 || sheet.name === 'Overview'),
    ...supportingSheets.filter((sheet) => sheet.rows.length > 0),
    ...perTableSheets,
  ].map(sortDefinition);
}

export function createSolutionWorkbook(solution: ParsedSolution, documentContext?: DocumentContext, options: ExcelExportOptions = {}): Promise<Blob> {
  const workbook = XLSX.utils.book_new();
  buildSheets(solution, documentContext, options).forEach((definition) => {
    const sheet = makeSheet(definition);
    XLSX.utils.book_append_sheet(workbook, sheet, definition.name);
  });
  return workbookBlob(workbook);
}

function workbookBlob(workbook: XLSX.WorkBook, contentsSheet?: string): Promise<Blob> {
  const maxCellTextLength = 32767;
  const continuationName = uniqueSheetName('Text Continuations', new Set(workbook.SheetNames.map((name) => name.toLowerCase())));
  const rows: CellValue[][] = [];
  const sourceLinks: string[] = [];

  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    for (const address of Object.keys(sheet)) {
      if (address.startsWith('!')) continue;
      const cell: XLSX.CellObject = sheet[address];
      if (typeof cell.v !== 'string' || cell.v.length <= maxCellTextLength) continue;

      const value = cell.v;
      const startRow = rows.length + (contentsSheet ? 4 : 2);
      let part = 1;
      for (let offset = 0; offset < value.length; part += 1) {
        let end = Math.min(offset + maxCellTextLength, value.length);
        // Keep UTF-16 surrogate pairs together at Excel's cell boundary.
        if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1])) end -= 1;
        const chunk = value.slice(offset, end);
        if (part === 1) cell.v = chunk;
        rows.push([name, address, part, chunk]);
        sourceLinks.push(internalLink(name, address));
        offset = end;
      }
      cell.c = [...(cell.c ?? []), {
        a: 'All-in-One Solution Documentation Generator',
        t: `Text exceeds Excel's ${maxCellTextLength}-character cell limit. Full text is preserved in numbered parts on '${continuationName}', starting at row ${startRow}.`,
      }];
      cell.l ??= { Target: internalLink(continuationName, `A${startRow}`), Tooltip: 'Read the full text in numbered parts' };
    }
  }

  if (rows.length > 0) {
    const sheet = contentsSheet ? makeInstallationGuideSheet({
      title: continuationName,
      rows: [
        { values: ['Text Continuations'], kind: 'title' }, { values: [''], kind: 'content' },
        { values: ['Worksheet', 'Cell', 'Part', 'Text'], kind: 'table-header' },
        ...rows.map((values): GuideRow => ({ values, kind: 'table-row' })),
      ],
    }) : makeSheet({ name: continuationName, headers: ['Worksheet', 'Cell', 'Part', 'Text'], rows });
    sourceLinks.forEach((target, index) => {
      const ref = `A${index + (contentsSheet ? 4 : 2)}`;
      sheet[ref].l = { Target: target, Tooltip: 'Return to the source cell' };
      sheet[ref].s = linkStyle;
    });
    XLSX.utils.book_append_sheet(workbook, sheet, continuationName);
  }
  if (contentsSheet) {
    const overview = workbook.Sheets[contentsSheet];
    const start = XLSX.utils.decode_range(overview['!ref']!).e.r + 2;
    const names = workbook.SheetNames.filter((name) => name !== contentsSheet);
    XLSX.utils.sheet_add_aoa(overview, [['Table of Contents'], ['Worksheet'], ...names.map((name) => [name])], { origin: { r: start, c: 0 } });
    overview[XLSX.utils.encode_cell({ r: start, c: 0 })].s = sectionTitleStyle;
    overview[XLSX.utils.encode_cell({ r: start + 1, c: 0 })].s = headerStyle;
    names.forEach((name, index) => {
      const cell = overview[XLSX.utils.encode_cell({ r: start + 2 + index, c: 0 })];
      cell.l = { Target: internalLink(name), Tooltip: `Go to ${name}` };
      cell.s = { ...metadataValueStyle, ...linkStyle };
    });
    registerExcelTable(overview, { s: { r: start + 1, c: 0 }, e: { r: start + 1 + names.length, c: 0 } });
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      sheet.E1 = {
        t: 's', v: 'Back to Contents', s: backButtonStyle,
        l: { Target: internalLink(contentsSheet, `A${start + 1}`), Tooltip: 'Return to the Table of Contents on Overview' },
      };
      const range = XLSX.utils.decode_range(sheet['!ref']!);
      range.e.c = Math.max(range.e.c, BACK_LINK_COLUMN);
      sheet['!ref'] = XLSX.utils.encode_range(range);
      const columns: XLSX.ColInfo[] = sheet['!cols'] ?? [];
      columns[BACK_LINK_COLUMN] = { wch: Math.max(columns[BACK_LINK_COLUMN]?.wch ?? 0, 24) };
      sheet['!cols'] = columns;
    }
  }
  const data = XLSX.write(workbook, { bookType: 'xlsx', type: 'array', cellStyles: true });
  return packageExcelWorkbook(workbook, data);
}

type GuideRowKind = 'title' | 'heading' | 'table-header' | 'table-row' | 'content';

interface GuideRow {
  values: CellValue[];
  kind: GuideRowKind;
}

interface GuideSheet {
  title: string;
  rows: GuideRow[];
}

function parseMarkdownTableRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let escaped = false;
  const content = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (const character of content) {
    if (escaped) {
      cell += character;
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (character === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function isMarkdownTableDivider(line: string): boolean {
  const cells = parseMarkdownTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function markdownTextToCell(line: string): string {
  return line
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/\\([\\|])/g, '$1')
    .replace(/^\s{0,3}(?:[-+*]|\d+\.)\s+/, '• ');
}

function makeInstallationGuideSheet(section: GuideSheet): XLSX.WorkSheet {
  const aoa = section.rows.map(({ values }) => values);
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  const columnCount = Math.max(1, ...section.rows.map(({ values }) => values.length));
  const firstRow = section.rows[0];
  if (firstRow?.kind === 'title') {
    for (let column = 0; column < columnCount; column += 1) {
      const ref = XLSX.utils.encode_cell({ r: 0, c: column });
      sheet[ref] = sheet[ref] ?? { t: 's', v: '' };
      sheet[ref].s = sheetTitleStyle;
    }
    sheet['!rows'] = [{ hpt: 26 }];
  }

  section.rows.forEach(({ values, kind }, rowIndex) => {
    values.forEach((_, columnIndex) => {
      const ref = XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex });
      const cell = sheet[ref];
      if (!cell) return;
      if (kind === 'table-header') cell.s = headerStyle;
      else if (kind === 'heading') cell.s = sectionTitleStyle;
      else if (kind !== 'title') cell.s = metadataValueStyle;
    });
  });

  sheet['!cols'] = Array.from({ length: columnCount }, (_, column) => {
    const longest = Math.max(12, ...section.rows.map(({ values }) => text(values[column]).split('\n')
      .reduce((max, line) => Math.max(max, line.length), 0)));
    const description = section.rows.some((row) => row.kind === 'table-header' && isDescriptionHeader(text(row.values[column])));
    return { wch: description ? DESCRIPTION_COLUMN_WIDTH : Math.min(Math.max(longest + 2, 16), columnCount === 1 ? 100 : 48) };
  });
  if (firstRow?.kind === 'title') {
    const width = sheet['!cols'][0].wch ?? 48;
    sheet['!rows'] = [{ hpt: Math.min(409, Math.max(26, Math.ceil(text(firstRow.values[0]).length / (width * 11 / 14)) * 18 + 6)) }];
  }
  section.rows.forEach((row, index) => {
    if (row.kind !== 'table-header') return;
    let end = index;
    while (section.rows[end + 1]?.kind === 'table-row') end += 1;
    registerExcelTable(sheet, { s: { r: index, c: 0 }, e: { r: end, c: row.values.length - 1 } });
  });
  const firstHeader = section.rows.findIndex((row) => row.kind === 'table-header');
  sheet['!freeze'] = { xSplit: 0, ySplit: firstHeader < 0 ? 1 : firstHeader + 1 };
  const heights: XLSX.RowInfo[] = sheet['!rows'] ?? [];
  section.rows.forEach(({ values, kind }, index) => {
    if (kind === 'title') return;
    const lines = Math.max(1, ...values.map((value, column) => text(value).split('\n')
      .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / ((sheet['!cols']?.[column]?.wch ?? 48) - 2))), 0)));
    heights[index] = { hpt: Math.min(409, Math.max(20, lines * 15 + 4)) };
  });
  sheet['!rows'] = heights;
  return sheet;
}

function installationDashboard(plan: InstallationAnalysis, detailSheets: Map<string, string>): XLSX.WorkSheet {
  const direct = new Set(plan.blockerDetails.filter((blocker) => blocker.kind === 'direct').map((blocker) => blocker.solution)).size;
  const waiting = new Set(plan.blockerDetails.filter((blocker) => blocker.kind === 'waiting').map((blocker) => blocker.solution)).size;
  const rows: GuideRow[] = [
    { values: ['Installation Dashboard'], kind: 'title' },
    { values: plan.selected.length
      ? [`${plan.installable.length} of ${plan.selected.length} solutions have a safe selected-set order.`, `${plan.blockers.size} blocked`,
        'Ready does not verify the target environment. Verify target prerequisites before importing.']
      : ['No solutions selected.', 'Not evaluated', 'Select solutions and regenerate; no dependencies or target prerequisites have been evaluated.'], kind: 'content' },
    { values: ['Installation decisions and next actions'], kind: 'heading' },
    { values: ['Metric', 'Count', 'Next action', 'Details worksheet'], kind: 'table-header' },
    ...([
      ['Selected solutions', plan.selected.length, 'Review solution versions and selected scope.', 'Installation Nodes'],
      ['Ready solutions', plan.installable.length, 'Verify target prerequisites, then import in numbered order.', 'Readiness Data'],
      ['Blocked solutions', plan.blockers.size, 'Do not import blocked solutions; resolve their recorded reasons and regenerate.', 'Blocker Details'],
      ['Directly blocked solutions', direct, 'Resolve missing packages, incompatible versions or incomplete manifests.', 'Blocker Details'],
      ['Waiting for blocked prerequisites', waiting, 'Fix the blocked providers before their dependent solutions.', 'Dependency Edges'],
      ['Circular dependency groups', plan.cycles.length, 'Break cycles, for example by extracting a shared base solution.', 'Cycle Membership'],
      ['Target prerequisite checks', plan.targetPrerequisites.length, 'Verify required applications and components in the target environment.', 'Target Prerequisites'],
      ['Dependency evidence edges', plan.prerequisiteEdges.length, 'Review evidence; several records may describe the same provider-consumer pair.', 'Dependency Evidence'],
      ['Unique provider-consumer pairs', [...plan.prerequisites.values()].reduce((sum, providers) => sum + providers.size, 0),
        'Providers must be imported before their consumers.', 'Dependency Edges'],
    ] satisfies CellValue[][]).map((values): GuideRow => ({ values, kind: 'table-row' })),
  ];
  rows.push(
    { values: [''], kind: 'content' },
    { values: ['Next imports after target verification (first five; full order in Readiness Data)'], kind: 'heading' },
    { values: ['Solution and version', 'Import step', 'Before importing', 'Details worksheet'], kind: 'table-header' },
    ...plan.installable.slice(0, 5).map((solution): GuideRow => ({
      kind: 'table-row',
      values: [
        `${solution.metadata.uniqueName} v${solution.metadata.version}`, plan.stepOf(solution)!,
        [...(plan.prerequisites.get(solution)?.keys() ?? [])].map((provider) => provider.metadata.uniqueName).join('; ') || 'No selected prerequisites; verify target requirements.',
        'Readiness Data',
      ],
    })),
  );
  if (!plan.installable.length) rows.push({ values: [plan.selected.length ? 'No safe import steps. Resolve blockers and regenerate.' : 'No solutions selected.'], kind: 'content' });

  const layers = new Map<number, number>();
  plan.readiness.forEach((layer) => layers.set(layer, (layers.get(layer) ?? 0) + 1));
  const kinds = [
    ['direct', 'Direct issues to resolve'], ['cycle', 'Circular dependency members'],
    ['waiting', 'Waiting for blocked prerequisites'], ['undetermined', 'Order requires investigation'],
  ] as const;
  const dependants = new Map<ParsedSolution, number>();
  plan.prerequisites.forEach((providers) => providers.forEach((_, provider) =>
    dependants.set(provider, (dependants.get(provider) ?? 0) + 1)));
  const summaries: Array<{
    title: string; header: string; unit: string; values: CellValue[][]; type: WorkbookChart['type']; note: string; limit?: number;
  }> = [
    {
      title: 'Installation readiness', header: 'Selected-set status', unit: 'Selected solutions', type: 'bar',
      values: plan.selected.length ? [['Ready after target checks', plan.installable.length], ['Blocked', plan.blockers.size]] : [],
      note: 'Ready describes selected-set order only. Target compatibility and availability still require verification.',
    },
    {
      title: 'Why solutions cannot be imported', header: 'Blocker category', unit: 'Affected solutions', type: 'bar',
      values: kinds.map(([kind, label]) => [label, new Set(plan.blockerDetails.filter((blocker) => blocker.kind === kind).map((blocker) => blocker.solution)).size] satisfies CellValue[])
        .filter((row) => Number(row[1]) > 0),
      note: 'Distinct solutions per category; categories can overlap. Open Blocker Details for component-level reasons.',
    },
    {
      title: 'Ready solutions by dependency depth', header: 'Readiness layer (zero-based)', unit: 'Ready solutions per layer', type: 'column', limit: 12,
      values: [...layers].sort(([left], [right]) => left - right).map(([layer, count]) => [`Layer ${layer}`, count]),
      note: 'Layer 0 has no selected prerequisites. Follow numbered import steps, not parallel imports. Chart shows the first 12 layers at most; the table below is complete.',
    },
    {
      title: 'Prerequisite impact', header: 'Selected prerequisite solution', unit: 'Direct dependent solutions', type: 'bar', limit: 10,
      values: [...dependants].map(([provider, count]): CellValue[] => [
        `${provider.metadata.uniqueName} v${provider.metadata.version}`, count,
      ]).sort((left, right) => Number(right[1]) - Number(left[1]) || text(left[0]).localeCompare(text(right[0]))),
      note: 'Review providers with most direct dependants first; check their status in Installation Nodes. Counts include ready and blocked consumers, not transitive impact. Chart shows up to 10 providers; the table is complete.',
    },
  ];
  const chartStart = rows.length + 2;
  const chartCount = summaries.filter((summary) => summary.values.length).length;
  rows.push({ values: ['Charts: labelled summaries; equivalent data tables follow below'], kind: 'heading' });
  for (let index = 0; index < Math.ceil(chartCount / 2) * 18 + 1; index += 1) rows.push({ values: [], kind: 'content' });
  const chartDefinitions: WorkbookChart[] = [];
  summaries.forEach(({ title, header, unit, values, type, note, limit }) => {
    rows.push({ values: [title], kind: 'heading' }, { values: [note], kind: 'content' });
    const headerRow = rows.length;
    rows.push({ values: [header, unit], kind: 'table-header' }, ...values.map((values): GuideRow => ({ values, kind: 'table-row' })));
    if (values.length) {
      const index = chartDefinitions.length;
      const row = chartStart + Math.floor(index / 2) * 18;
      const column = index % 2 * 3;
      const range = { s: { r: headerRow, c: 0 }, e: { r: headerRow + Math.min(values.length, limit ?? values.length), c: 1 } };
      chartDefinitions.push({
        title: limit && values.length > limit ? `${title} (first ${limit})` : title, type,
        categoryTitle: header, valueTitle: unit, range,
        anchor: { s: { r: row, c: column }, e: { r: row + 17, c: column + 3 } },
        description: `${title}. ${values.slice(0, limit).map((value) => `${value[0]}: ${value[1]}`).join('; ')}. ${note}`,
      });
    } else rows.push({ values: [plan.selected.length ? 'No applicable solutions.' : 'Not evaluated: no solutions selected.'], kind: 'content' });
    rows.push({ values: [''], kind: 'content' });
  });
  const sheet = makeInstallationGuideSheet({ title: 'Dashboard', rows });
  rows.forEach(({ values, kind }, index) => {
    if (kind !== 'table-row' || values.length < 4) return;
    const target = detailSheets.get(text(values[3]));
    if (!target) throw new Error(`Installation dashboard target is unavailable: ${values[3]}`);
    const cell = sheet[`D${index + 1}`];
    cell.l = { Target: internalLink(target), Tooltip: `Open ${target} for details and actions` };
    cell.s = { ...metadataValueStyle, ...linkStyle };
  });
  sheet['!cols'] = [32, 18, 32, 32, 24, 26].map((wch) => ({ wch }));
  // Explicit widths keep the decision table and two-column chart grid within a compact dashboard.
  rows.forEach(({ values }, index) => {
    const lines = Math.max(1, ...values.map((value, column) => Math.ceil(text(value).length / ((sheet['!cols']?.[column]?.wch ?? 32) - 2))));
    sheet['!rows']![index] = { hpt: Math.min(409, Math.max(index === 0 ? 26 : 20, lines * 15 + 4)) };
  });
  chartDefinitions.forEach((chart) => registerWorkbookChart(sheet, chart));
  // Keep the dashboard title visible while its independently headed tables scroll.
  sheet['!freeze'] = { xSplit: 0, ySplit: 1 };
  return sheet;
}

function installationDataSheets(plan: InstallationAnalysis): SheetDefinition[] {
  const name = (solution: ParsedSolution) => solution.metadata.uniqueName;
  const id = (solution: ParsedSolution) => plan.ids.get(solution)!;
  const managed = (solution: ParsedSolution) => solution.metadata.isManaged ? 'Managed' : 'Unmanaged';
  const cycleFor = (solution: ParsedSolution) => plan.cycles.filter((cycle) => cycle.members.includes(solution)).map((cycle) => cycle.id).join('; ');
  const edges = plan.prerequisiteEdges.map(({ provider, consumer, reason, dependency }) => {
    const identity = dependency ? requiredComponentIdentity(dependency) : undefined;
    const cycle = plan.cycles.filter((entry) => entry.members.includes(provider) && entry.members.includes(consumer))
      .map((entry) => entry.id).join('; ');
    return [
      id(provider), name(provider), provider.metadata.version, id(consumer), name(consumer), consumer.metadata.version,
      reason, dependency ? describeDependent(dependency) : 'Solution import',
      dependency ? describeRequired(dependency) : `Solution: ${name(provider)}`,
      identity?.schemaName || '', identity?.id || '', cycle,
    ];
  });
  const evidence: CellValue[][] = plan.analysis.resolutions.map((resolution) => {
    const identity = requiredComponentIdentity(resolution.dependency);
    return [
      id(resolution.consumerSolution), resolution.consumer, 'Declared import prerequisite',
      DEPENDENCY_STATUS_LABELS[resolution.status],
      resolution.providers.map(id).join('; '), resolution.providers.map(name).join('; '),
      describeDependent(resolution.dependency), describeRequired(resolution.dependency),
      identity.table, identity.column, identity.schemaName, identity.id,
      resolution.owner || '', resolution.reason,
      resolution.dependency.environmentSolutions?.status || 'unsearched',
      describeDependencyLocations(resolution.dependency),
    ];
  });
  plan.inferredReferences.forEach((reference) => {
    const identity = requiredComponentIdentity(reference.dependency);
    evidence.push([
      id(reference.consumer), name(reference.consumer), 'Inferred email template reference',
      reference.status === 'missing' ? 'Not found; verification only' : DEPENDENCY_STATUS_LABELS[reference.status],
      reference.providers.map(id).join('; '), reference.providers.map(name).join('; '),
      describeDependent(reference.dependency), describeRequired(reference.dependency),
      identity.table, identity.column, identity.schemaName, identity.id, '', reference.resolution,
      'unsearched', 'Not searched',
    ]);
  });
  const sourceMembership: CellValue[][] = [];
  plan.analysis.resolutions.forEach(({ consumerSolution, dependency }) => {
    const search = dependency.environmentSolutions;
    const candidates = search?.status === 'complete' || search?.status === 'partial' ? search.solutions : [];
    if (!candidates.length) {
      sourceMembership.push([
        id(consumerSolution), name(consumerSolution), describeRequired(dependency), search?.status || 'unsearched',
        '', '', '', '', '', '', describeDependencyLocations(dependency),
      ]);
      return;
    }
    candidates.forEach((source) => {
      const role = isSourceContainer(source.uniqueName) ? 'Source container, not an installation package'
        : source.tableShellOnly ? 'Table shell only; child components are not implied'
          : 'Source membership candidate; target availability not verified';
      sourceMembership.push([
        id(consumerSolution), name(consumerSolution), describeRequired(dependency), search!.status,
        source.uniqueName, source.version || '', source.isManaged === undefined ? 'Unknown' : source.isManaged ? 'Managed' : 'Unmanaged',
        source.tableShellOnly ? 'Yes' : 'No', source.viaTableName || source.viaTableId || '', role,
        describeDependencyLocations(dependency),
      ]);
    });
  });

  return [
    {
      name: 'Installation Nodes',
      headers: ['Solution ID', 'Solution', 'Display Name', 'Version', 'Management', 'Status', 'Installation Step', 'Readiness Layer', 'Cycle'],
      rows: plan.selected.map((solution) => [
        id(solution), name(solution), solution.metadata.displayName || '', solution.metadata.version, managed(solution),
        plan.blockers.has(solution) ? 'Blocked' : 'Ready', plan.stepOf(solution) ?? '',
        plan.readiness.get(solution) ?? '', cycleFor(solution),
      ]),
    },
    {
      name: 'Dependency Edges',
      headers: ['Provider ID', 'Provider', 'Provider Version', 'Consumer ID', 'Consumer', 'Consumer Version', 'Evidence Type',
        'Dependent Component', 'Required Component', 'Schema / Logical Name', 'Component ID', 'Cycle'],
      rows: edges,
    },
    {
      name: 'Cycle Membership',
      headers: ['Cycle', 'Role', 'Solution ID', 'Solution', 'Version', 'Management', 'Other Cycle Membership'],
      rows: plan.cycles.flatMap((cycle) => [
        ...cycle.members.map((solution) => [cycle.id, 'Cycle member', id(solution), name(solution), solution.metadata.version, managed(solution), '']),
        ...cycle.waiting.map((solution) => [cycle.id, 'Downstream of cycle', id(solution), name(solution), solution.metadata.version, managed(solution), cycleFor(solution)]),
      ]),
    },
    {
      name: 'Readiness Data',
      headers: ['Layer', 'Installation Step', 'Solution ID', 'Solution', 'Version', 'Prerequisite IDs'],
      rows: plan.installable.map((solution) => [
        plan.readiness.get(solution)!, plan.stepOf(solution)!, id(solution), name(solution), solution.metadata.version,
        [...(plan.prerequisites.get(solution)?.keys() ?? [])].map(id).join('; '),
      ]),
    },
    {
      name: 'Blocker Details',
      headers: ['Solution ID', 'Solution', 'Version', 'Blocker Type', 'Reason', 'Dependent Component', 'Required Component',
        'Schema / Logical Name', 'Component ID', 'Detail', 'Source Evidence'],
      rows: plan.blockerDetails.map((blocker) => {
        const identity = blocker.dependency ? requiredComponentIdentity(blocker.dependency) : undefined;
        return [
          id(blocker.solution), name(blocker.solution), blocker.solution.metadata.version, blocker.kind, blocker.reason,
          blocker.dependency ? describeDependent(blocker.dependency) : '',
          blocker.dependency ? describeRequired(blocker.dependency) : '',
          identity?.schemaName || '', identity?.id || '', blocker.detail || '',
          blocker.dependency ? describeDependencyLocations(blocker.dependency) : '',
        ];
      }),
    },
    {
      name: 'Dependency Evidence',
      headers: ['Consumer ID', 'Consumer', 'Evidence Type', 'Classification', 'Provider IDs', 'Providers',
        'Dependent Component', 'Required Component', 'Table', 'Column', 'Schema / Logical Name', 'Component ID',
        'Expected Owner', 'Detail', 'Source Search Status', 'Source Evidence'],
      rows: evidence,
    },
    {
      name: 'Target Prerequisites',
      headers: ['Consumer ID', 'Consumer', 'Version', 'Owner / Application', 'Required Component', 'Schema / Logical Name', 'Component ID', 'Verification Detail'],
      rows: plan.targetPrerequisites.map((prerequisite) => {
        const identity = prerequisite.dependency ? requiredComponentIdentity(prerequisite.dependency) : undefined;
        return [
          id(prerequisite.consumer), name(prerequisite.consumer), prerequisite.consumer.metadata.version,
          prerequisite.owner, prerequisite.required, identity?.schemaName || '', identity?.id || '', prerequisite.detail,
        ];
      }),
    },
    {
      name: 'Source Membership',
      headers: ['Consumer ID', 'Consumer', 'Required Component', 'Search Status', 'Source Solution', 'Version',
        'Management', 'Table Shell Only', 'Via Table', 'Source Role', 'Source Evidence'],
      rows: sourceMembership,
    },
  ];
}

/**
 * Creates a workbook rendition of the generated installation guide. Each
 * guide section gets a worksheet, with linked contents on Overview. With analysis,
 * a dashboard and structured evidence sheets are added; Mermaid source is omitted.
 */
export function createInstallationGuideWorkbook(markdown: string, analysis?: InstallationAnalysis): Promise<Blob> {
  const sections: GuideSheet[] = [{ title: 'Overview', rows: [{ values: ['Solution Installation Guide'], kind: 'title' }] }];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let mermaidFence: { marker: string; length: number } | undefined;
  let inContents = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (mermaidFence) {
      const closing = line.match(/^ {0,3}(`+|~+)\s*$/);
      if (closing && closing[1][0] === mermaidFence.marker && closing[1].length >= mermaidFence.length) mermaidFence = undefined;
      continue;
    }
    const opening = line.match(/^ {0,3}(`{3,}|~{3,})\s*mermaid(?:\s|$)/i);
    if (opening) {
      mermaidFence = { marker: opening[1][0], length: opening[1].length };
      continue;
    }
    const sectionHeading = line.match(/^##\s+(.+)$/);
    if (sectionHeading) {
      inContents = /^table of contents$/i.test(sectionHeading[1].trim());
      if (inContents) continue;
      sections.push({ title: sectionHeading[1], rows: [{ values: [sectionHeading[1]], kind: 'title' }] });
      continue;
    }
    if (inContents || /^\s*(?:\[[^\]]*back to top[^\]]*\]\(#[^)]*\)|back to top)\s*$/i.test(line)) continue;

    const currentSection = sections[sections.length - 1];
    if (/^#\s+/.test(line)) {
      const title = markdownTextToCell(line.replace(/^#\s+/, ''));
      if (sections.length === 1 && sections[0].rows.length === 1) {
        sections[0].rows[0] = { values: [title], kind: 'title' };
      } else {
        currentSection.rows.push({ values: [title], kind: 'heading' });
      }
      continue;
    }

    const nextLine = lines[index + 1];
    if (line.trim().startsWith('|') && nextLine?.trim().startsWith('|') && isMarkdownTableDivider(nextLine)) {
      const header = parseMarkdownTableRow(line).map(markdownTextToCell);
      currentSection.rows.push({ values: header, kind: 'table-header' });
      index += 2;
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        const values = parseMarkdownTableRow(lines[index]).map(markdownTextToCell);
        while (header.length < values.length) header.push(`Column ${header.length + 1}`);
        currentSection.rows.push({ values, kind: 'table-row' });
        index += 1;
      }
      index -= 1;
      continue;
    }

    if (!line.trim()) {
      currentSection.rows.push({ values: [''], kind: 'content' });
      continue;
    }

    const heading = line.match(/^#{3,6}\s+(.+)$/);
    const content = markdownTextToCell(line.replace(/^>\s?/, '').replace(/^#{3,6}\s+/, ''));
    currentSection.rows.push({ values: [content], kind: heading ? 'heading' : 'content' });
  }

  const workbook = XLSX.utils.book_new();
  const usedNames = new Set<string>();
  const overviewName = uniqueSheetName(sections[0].title, usedNames);
  const dashboardName = analysis ? uniqueSheetName('Dashboard', usedNames) : undefined;
  const sectionNames = sections.map((section, index) => index === 0 ? overviewName : uniqueSheetName(section.title, usedNames));
  const dataSheets = analysis ? installationDataSheets(analysis).map((definition) => ({
    definition, name: uniqueSheetName(definition.name, usedNames),
  })) : [];
  const detailSheets = new Map(dataSheets.map(({ definition, name }) => [definition.name, name]));
  sections.forEach((section, index) => {
    XLSX.utils.book_append_sheet(workbook, makeInstallationGuideSheet(section), sectionNames[index]);
    if (index === 0 && analysis && dashboardName) {
      XLSX.utils.book_append_sheet(workbook, installationDashboard(analysis, detailSheets), dashboardName);
    }
  });
  if (analysis) {
    dataSheets.forEach(({ definition, name }) => {
      XLSX.utils.book_append_sheet(workbook, makeInstallationGuideSheet({
        title: definition.name,
        rows: [
          { values: [definition.name], kind: 'title' }, { values: [''], kind: 'content' },
          { values: definition.headers, kind: 'table-header' },
          ...sortDefinition(definition).rows.map((values): GuideRow => ({ values, kind: 'table-row' })),
        ],
      }), name);
    });
  }
  return workbookBlob(workbook, overviewName);
}

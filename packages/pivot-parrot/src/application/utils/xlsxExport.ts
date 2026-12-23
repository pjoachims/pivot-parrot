/**
 * Native styled Excel (.xlsx) export using JSZip (zero extra dependencies).
 *
 * Respects the active RowLayout (Compact / Outline / Tabular + Repeat Item Labels),
 * applies bold headers, subtotal/grand-total fills and borders, Excel number formats,
 * frozen header/label panes, native outline grouping (+/-), and auto-fitted column widths.
 */

import JSZip from 'jszip';
import { buildPivotGrid, DEFAULT_ROW_LAYOUT, type PivotGrid, type RowLayout } from './export';
import { computeLeafColumns } from './columnHelpers';
import { displayTotals } from './displayTotals';
import { findValueFormat, resolveFormat } from './formatters';
import { columnLabel, cellAddress } from '../../domain/sheet/sheet';
import type { SQLDialect } from '../../domain/query/dialects/SQLDialect';
import type { ValueFormat } from '../../domain/models/types';

function stripIllegalXmlChars(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || code >= 0x20) {
      out += text[i];
    }
  }
  return out;
}

function escapeXml(text: string): string {
  // Strip XML 1.0 illegal control characters and escape entities
  return stripIllegalXmlChars(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

type NumFmtKind = 'general' | 'int' | 'dec2' | 'pct1' | 'pct2' | 'usd' | 'eur' | 'gbp';

const NUM_FMT_INDEX: Record<NumFmtKind, number> = {
  general: 0,
  int: 1,
  dec2: 2,
  pct1: 3,
  pct2: 4,
  usd: 5,
  eur: 6,
  gbp: 7
};

function pickNumFmtKind(format: ValueFormat | undefined, isPercentCell: boolean): NumFmtKind {
  if (isPercentCell || format?.type === 'percentage') {
    const dec = format?.decimals ?? 1;
    return dec >= 2 ? 'pct2' : 'pct1';
  }
  if (format?.type === 'currency') {
    const cur = (format.currency || 'USD').toUpperCase();
    if (cur === 'EUR') return 'eur';
    if (cur === 'GBP') return 'gbp';
    return 'usd';
  }
  if (format) {
    const resolved = resolveFormat(format);
    return resolved.decimals === 0 ? 'int' : 'dec2';
  }
  return 'general';
}

/**
 * Style index layout in xl/styles.xml:
 *   0       : general text / default
 *   1       : header (bold, header fill, bottom thin border)
 *   2       : row label (normal, left align)
 *   3..10   : normal value cell × 8 numFmts
 *   11      : subtotal label (bold, emphasis fill, top thin border)
 *   12..19  : subtotal value cell × 8 numFmts (bold, emphasis fill, top thin border)
 *   20      : grand total label (bold, emphasis fill, top thin + bottom double border)
 *   21..28  : grand total value cell × 8 numFmts (bold, emphasis fill, top thin + bottom double border)
 */
function styleIndexFor(role: 'header' | 'label' | 'value' | 'subtotal-label' | 'subtotal-value' | 'total-label' | 'total-value', fmt: NumFmtKind = 'general'): number {
  const offset = NUM_FMT_INDEX[fmt];
  switch (role) {
    case 'header': return 1;
    case 'label': return 2;
    case 'value': return 3 + offset;
    case 'subtotal-label': return 11;
    case 'subtotal-value': return 12 + offset;
    case 'total-label': return 20;
    case 'total-value': return 21 + offset;
  }
}

function buildStylesXml(): string {
  const numFmtIds = [0, 164, 165, 166, 167, 168, 169, 170];
  const xfs: string[] = [
    // 0: default
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    // 1: header
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    // 2: row label
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    // 3..10: normal value
    ...numFmtIds.map(id => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`),
    // 11: subtotal label
    '<xf numFmtId="0" fontId="1" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    // 12..19: subtotal value
    ...numFmtIds.map(id => `<xf numFmtId="${id}" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`),
    // 20: grand total label
    '<xf numFmtId="0" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    // 21..28: grand total value
    ...numFmtIds.map(id => `<xf numFmtId="${id}" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`)
  ];

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="7">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="#,##0.00"/>
    <numFmt numFmtId="166" formatCode="0.0%"/>
    <numFmt numFmtId="167" formatCode="0.00%"/>
    <numFmt numFmtId="168" formatCode="&quot;$&quot;#,##0.00"/>
    <numFmt numFmtId="169" formatCode="&quot;€&quot;#,##0.00"/>
    <numFmt numFmtId="170" formatCode="&quot;£&quot;#,##0.00"/>
  </numFmts>
  <fonts count="2">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEDF2F7"/></patternFill></fill>
  </fills>
  <borders count="4">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left/><right/><top/><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border>
    <border><left/><right/><top style="thin"><color rgb="FF9CA3AF"/></top><bottom style="double"><color rgb="FF6B7280"/></bottom><diagonal/></border>
    <border><left/><right/><top style="thin"><color rgb="FFE5E7EB"/></top><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="${xfs.length}">
    ${xfs.join('\n    ')}
  </cellXfs>
</styleSheet>`;
}

function buildWorksheetXml(grid: PivotGrid, colFormats: Array<ValueFormat | undefined>): string {
  const numRows = grid.cells.length;
  const numCols = Math.max(1, ...grid.cells.map(r => r.length));
  const headerRows = grid.rows.filter(r => r.kind === 'header').length;
  const labelCols = grid.columns.filter(c => c === 'label').length;

  // Track max text width per column for auto-fitting
  const maxWidths = Array(numCols).fill(8);
  let maxOutline = 0;

  const rowXmls: string[] = [];

  for (let r = 0; r < numRows; r++) {
    const rowCells = grid.cells[r] || [];
    const rowMeta = grid.rows[r];
    const rowNum = r + 1;
    const isHeader = rowMeta?.kind === 'header';
    const isSubtotal = rowMeta?.kind === 'subtotal';
    const isTotal = rowMeta?.kind === 'total';
    const outlineLevel =
      rowMeta && (rowMeta.kind === 'item' || rowMeta.kind === 'subtotal')
        ? Math.min(7, rowMeta.depth)
        : 0;
    if (outlineLevel > maxOutline) maxOutline = outlineLevel;

    const cellXmls: string[] = [];
    for (let c = 0; c < rowCells.length; c++) {
      const cell = rowCells[c];
      if (cell === null || cell === undefined || cell === '') {
        // Still apply header/subtotal/total background style so shaded rows stay continuous
        if (isHeader || isSubtotal || isTotal) {
          const ref = cellAddress(c, r);
          const s = isHeader
            ? styleIndexFor('header')
            : isTotal
              ? styleIndexFor(c < labelCols ? 'total-label' : 'total-value')
              : styleIndexFor(c < labelCols ? 'subtotal-label' : 'subtotal-value');
          cellXmls.push(`<c r="${ref}" s="${s}"/>`);
        }
        continue;
      }

      const ref = cellAddress(c, r);
      const isLabelCol = c < labelCols;
      const isPercentObj = typeof cell === 'object' && cell !== null && 'percent' in cell;
      const numericVal = isPercentObj
        ? (cell as { percent: number }).percent
        : typeof cell === 'number'
          ? cell
          : typeof cell === 'bigint'
            ? Number(cell)
            : null;

      if (!isHeader && numericVal !== null && Number.isFinite(numericVal)) {
        const fmtKind = pickNumFmtKind(colFormats[c], isPercentObj);
        const colKind = grid.columns[c];
        const s = isTotal || colKind === 'total'
          ? styleIndexFor('total-value', fmtKind)
          : isSubtotal || colKind === 'subtotal'
            ? styleIndexFor('subtotal-value', fmtKind)
            : styleIndexFor('value', fmtKind);
        const displayLen = Math.min(20, String(Math.round(numericVal)).length + 6);
        if (displayLen > maxWidths[c]) maxWidths[c] = displayLen;
        cellXmls.push(`<c r="${ref}" s="${s}"><v>${numericVal}</v></c>`);
      } else {
        const text = cell instanceof Date
          ? (isNaN(cell.getTime()) ? '' : cell.toISOString().slice(0, 10))
          : String(cell);
        if (text.length + 3 > maxWidths[c]) maxWidths[c] = Math.min(44, text.length + 3);
        const s = isHeader
          ? styleIndexFor('header')
          : isTotal
            ? styleIndexFor(isLabelCol ? 'total-label' : 'total-value')
            : isSubtotal
              ? styleIndexFor(isLabelCol ? 'subtotal-label' : 'subtotal-value')
              : styleIndexFor('label');
        cellXmls.push(`<c r="${ref}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`);
      }
    }

    const outlineAttr = outlineLevel > 0 ? ` outlineLevel="${outlineLevel}"` : '';
    rowXmls.push(`<row r="${rowNum}"${outlineAttr}>${cellXmls.join('')}</row>`);
  }

  const colsXml = maxWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(10, Math.min(44, w))}" customWidth="1"/>`)
    .join('');

  const lastCol = columnLabel(numCols - 1);
  const dimension = `A1:${lastCol}${Math.max(1, numRows)}`;

  const freezePane =
    headerRows > 0 && headerRows < numRows
      ? `<pane${labelCols > 0 ? ` xSplit="${labelCols}"` : ''} ySplit="${headerRows}" topLeftCell="${cellAddress(labelCols, headerRows)}" activePane="bottomRight" state="frozen"/>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="${dimension}"/>
  <sheetViews>
    <sheetView tabSelected="1" workbookViewId="0">${freezePane}</sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="18"${maxOutline > 0 ? ` outlineLevelRow="${maxOutline}"` : ''}/>
  <cols>${colsXml}</cols>
  <sheetData>
    ${rowXmls.join('\n    ')}
  </sheetData>
</worksheet>`;
}

/** Build a styled `.xlsx` workbook Blob from the current pivot display data. */
export async function buildPivotXLSX(
  data: any,
  config: any,
  dtypes: Record<string, string> = {},
  dialect: SQLDialect | null = null,
  layout: RowLayout = DEFAULT_ROW_LAYOUT
): Promise<Blob> {
  const rowFields = (config?.rows || []).map((f: any) => (typeof f === 'string' ? f : f.id));
  const totals = displayTotals(config);
  const leafCols = computeLeafColumns(data, totals.grandTotalCol, totals.colSubtotals);
  const grid = buildPivotGrid(
    data,
    leafCols,
    rowFields,
    totals.rowSubtotals,
    totals.grandTotalRow,
    config,
    dtypes,
    dialect,
    undefined,
    layout
  );

  const labelColCount = grid.columns.filter(c => c === 'label').length;
  const colFormats: Array<ValueFormat | undefined> = [
    ...Array(labelColCount).fill(undefined),
    ...leafCols.map((leaf: any) => (leaf.metric ? findValueFormat(config, leaf.metric) : undefined))
  ];

  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/workbook" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Pivot" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file('xl/styles.xml', buildStylesXml());
  zip.file('xl/worksheets/sheet1.xml', buildWorksheetXml(grid, colFormats));

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
}

/** Generate and download a styled `.xlsx` file for the pivot table. */
export async function exportPivotXLSX(
  data: any,
  config: any,
  dtypes: Record<string, string> = {},
  dialect: SQLDialect | null = null,
  layout: RowLayout = DEFAULT_ROW_LAYOUT
): Promise<void> {
  const blob = await buildPivotXLSX(data, config, dtypes, dialect, layout);
  const today = new Date().toISOString().slice(0, 10);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `pivot_${today}.xlsx`;
  link.click();
  URL.revokeObjectURL(link.href);
}

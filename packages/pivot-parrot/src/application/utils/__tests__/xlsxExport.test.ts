import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { buildPivotDisplayData } from '../../../domain/pivot';
import { buildPivotXLSX } from '../xlsxExport';

const sampleRows: any[] = [
  { region: 'North & Co', city: 'Hamburg', year: '2024', sum_sales: 1200.5, _grouping_region: 0, _grouping_city: 0, _grouping_year: 0 },
  { region: 'North & Co', city: 'Kiel', year: '2024', sum_sales: 300, _grouping_region: 0, _grouping_city: 0, _grouping_year: 0 },
  { region: 'North & Co', city: null, year: '2024', sum_sales: 1500.5, _grouping_region: 0, _grouping_city: 1, _grouping_year: 0 },
  { region: 'North & Co', city: 'Hamburg', year: null, sum_sales: 1200.5, _grouping_region: 0, _grouping_city: 0, _grouping_year: 1 },
  { region: 'North & Co', city: 'Kiel', year: null, sum_sales: 300, _grouping_region: 0, _grouping_city: 0, _grouping_year: 1 },
  { region: 'North & Co', city: null, year: null, sum_sales: 1500.5, _grouping_region: 0, _grouping_city: 1, _grouping_year: 1 },
  { region: null, city: null, year: '2024', sum_sales: 1500.5, _grouping_region: 1, _grouping_city: 1, _grouping_year: 0 },
  { region: null, city: null, year: null, sum_sales: 1500.5, _grouping_region: 1, _grouping_city: 1, _grouping_year: 1 }
];

describe('buildPivotXLSX', () => {
  const config = {
    rows: ['region', 'city'],
    columns: ['year'],
    values: [{ field: 'sales', aggregation: 'sum', format: { type: 'currency', currency: 'EUR', decimals: 2 } }],
    filters: []
  };

  it('produces a valid OOXML .xlsx zip with frozen panes, real numeric cells, outline levels, and XML escaping', async () => {
    const data = buildPivotDisplayData(sampleRows, config.rows, config.columns, config.values);
    const blob = await buildPivotXLSX(data, config, {}, null, { form: 'tabular', repeatLabels: true });

    const zip = await JSZip.loadAsync(blob);
    expect(zip.file('[Content_Types].xml')).toBeTruthy();
    expect(zip.file('_rels/.rels')).toBeTruthy();
    expect(zip.file('xl/workbook.xml')).toBeTruthy();
    expect(zip.file('xl/_rels/workbook.xml.rels')).toBeTruthy();
    expect(zip.file('xl/styles.xml')).toBeTruthy();
    expect(zip.file('xl/worksheets/sheet1.xml')).toBeTruthy();

    const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const stylesXml = await zip.file('xl/styles.xml')!.async('string');

    // Escaped ampersand in label
    expect(sheetXml).toContain('North &amp; Co');
    // Real numeric value (not string)
    expect(sheetXml).toContain('<v>1200.5</v>');
    // Frozen pane after 2 header rows and 2 tabular row-label columns
    expect(sheetXml).toContain('xSplit="2" ySplit="2"');
    expect(sheetXml).toContain('state="frozen"');
    // Native Excel outline grouping
    expect(sheetXml).toContain('outlineLevel="1"');
    // EUR currency format in styles.xml
    expect(stylesXml).toContain('formatCode="&quot;€&quot;#,##0.00"');
  });
});

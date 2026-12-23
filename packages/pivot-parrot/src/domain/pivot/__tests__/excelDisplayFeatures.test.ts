import { describe, it, expect } from 'vitest';
import { buildPivotDisplayData } from '../index';
import { applyShowValuesAs } from '../showValuesAs';
import type { SortConfig, ValueConfig } from '../../models/types';

const g2 = (region: number, city: number) => ({ _grouping_region: region, _grouping_city: city });

const multiLevelRows: any[] = [
  { region: 'West', city: 'Q10', sum_sales: 50, ...g2(0, 0) },
  { region: 'West', city: 'Q2', sum_sales: 150, ...g2(0, 0) },
  { region: 'West', city: null, sum_sales: 200, ...g2(0, 1) },
  { region: 'East', city: 'Boston', sum_sales: 80, ...g2(0, 0) },
  { region: 'East', city: 'Albany', sum_sales: 20, ...g2(0, 0) },
  { region: 'East', city: null, sum_sales: 100, ...g2(0, 1) },
  { region: null, city: null, sum_sales: 300, ...g2(1, 1) }
];

describe('Per-field label and value sorting', () => {
  const values: ValueConfig[] = [{ field: 'sales', aggregation: 'sum' }];

  it('sorts outer row field by label A→Z and inner row field by value Desc independently', () => {
    const sortConfig: SortConfig = {
      valueKey: null,
      direction: 'desc',
      rowSorts: {
        region: { mode: 'label', direction: 'asc' },
        city: { mode: 'value', direction: 'desc', valueKey: 'sum_sales' }
      }
    };
    const data = buildPivotDisplayData(multiLevelRows, ['region', 'city'], [], values, sortConfig);
    expect(data.rowGroups.map(n => n.label)).toEqual(['East', 'West']);
    expect(data.rowGroups[0].children.map(n => n.label)).toEqual(['Boston', 'Albany']);
    expect(data.rowGroups[1].children.map(n => n.label)).toEqual(['Q2', 'Q10']);
  });

  it('uses natural numeric ordering when sorting labels (Q2 before Q10) and reverses cleanly for Z→A', () => {
    const asc = buildPivotDisplayData(multiLevelRows, ['region', 'city'], [], values, {
      valueKey: null,
      direction: 'desc',
      rowSorts: {
        region: { mode: 'label', direction: 'desc' },
        city: { mode: 'label', direction: 'asc' }
      }
    });
    expect(asc.rowGroups.map(n => n.label)).toEqual(['West', 'East']);
    expect(asc.rowGroups[0].children.map(n => n.label)).toEqual(['Q2', 'Q10']);
  });

  it('sorts column members by label Z→A and by Grand Total value Desc', () => {
    const colRows: any[] = [
      { region: 'East', quarter: 'Q1', sum_sales: 10, _grouping_region: 0, _grouping_quarter: 0 },
      { region: 'East', quarter: 'Q2', sum_sales: 90, _grouping_region: 0, _grouping_quarter: 0 },
      { region: 'East', quarter: 'Q3', sum_sales: 40, _grouping_region: 0, _grouping_quarter: 0 },
      { region: 'East', quarter: null, sum_sales: 140, _grouping_region: 0, _grouping_quarter: 1 },
      { region: null, quarter: 'Q1', sum_sales: 10, _grouping_region: 1, _grouping_quarter: 0 },
      { region: null, quarter: 'Q2', sum_sales: 90, _grouping_region: 1, _grouping_quarter: 0 },
      { region: null, quarter: 'Q3', sum_sales: 40, _grouping_region: 1, _grouping_quarter: 0 },
      { region: null, quarter: null, sum_sales: 140, _grouping_region: 1, _grouping_quarter: 1 }
    ];

    const byLabelDesc = buildPivotDisplayData(colRows, ['region'], ['quarter'], values, {
      valueKey: null,
      direction: 'desc',
      colSorts: { quarter: { mode: 'label', direction: 'desc' } }
    });
    expect(byLabelDesc._columnOutline?.filter(c => c.path.length === 1).map(c => c.path[0])).toEqual(['Q3', 'Q2', 'Q1']);

    const byValueDesc = buildPivotDisplayData(colRows, ['region'], ['quarter'], values, {
      valueKey: null,
      direction: 'desc',
      colSorts: { quarter: { mode: 'value', direction: 'desc', valueKey: 'sum_sales' } }
    });
    expect(byValueDesc._columnOutline?.filter(c => c.path.length === 1).map(c => c.path[0])).toEqual(['Q2', 'Q3', 'Q1']);
  });
});

describe('Show Values As client-side calculations', () => {
  const rows2d: any[] = [
    { region: 'East', year: '2023', sum_sales: 25, _grouping_region: 0, _grouping_year: 0 },
    { region: 'East', year: '2024', sum_sales: 75, _grouping_region: 0, _grouping_year: 0 },
    { region: 'East', year: null, sum_sales: 100, _grouping_region: 0, _grouping_year: 1 },
    { region: 'West', year: '2023', sum_sales: 100, _grouping_region: 0, _grouping_year: 0 },
    { region: 'West', year: '2024', sum_sales: 200, _grouping_region: 0, _grouping_year: 0 },
    { region: 'West', year: null, sum_sales: 300, _grouping_region: 0, _grouping_year: 1 },
    { region: null, year: '2023', sum_sales: 125, _grouping_region: 1, _grouping_year: 0 },
    { region: null, year: '2024', sum_sales: 275, _grouping_region: 1, _grouping_year: 0 },
    { region: null, year: null, sum_sales: 400, _grouping_region: 1, _grouping_year: 1 }
  ];

  const runShowAs = (showAs: ValueConfig['showAs']) => {
    const vals: ValueConfig[] = [{ field: 'sales', aggregation: 'sum', showAs }];
    const built = buildPivotDisplayData(rows2d, ['region'], ['year'], vals, {
      valueKey: null,
      direction: 'desc',
      rowSorts: { region: { mode: 'label', direction: 'asc' } }
    });
    return applyShowValuesAs(built, vals, ['region']);
  };

  it('computes % of Grand Total', () => {
    const data = runShowAs('percentOfGrandTotal');
    // Columns: [2023, 2024, Grand Total]
    expect(data.rowGroups[0].values).toEqual([25 / 400, 75 / 400, 100 / 400]);
    expect(data.rowGroups[1].values).toEqual([100 / 400, 200 / 400, 300 / 400]);
    expect(data.grandTotal).toEqual([125 / 400, 275 / 400, 1]);
  });

  it('computes % of Row Total', () => {
    const data = runShowAs('percentOfRowTotal');
    expect(data.rowGroups[0].values).toEqual([0.25, 0.75, 1]);
    expect(data.rowGroups[1].values[2]).toBeCloseTo(1);
    expect(data.rowGroups[1].values[0]).toBeCloseTo(100 / 300);
  });

  it('computes % of Column Total', () => {
    const data = runShowAs('percentOfColumnTotal');
    expect(data.rowGroups[0].values[0]).toBeCloseTo(25 / 125);
    expect(data.rowGroups[1].values[0]).toBeCloseTo(100 / 125);
    expect(data.grandTotal).toEqual([1, 1, 1]);
  });

  it('computes % of Parent Row for nested hierarchies', () => {
    const vals: ValueConfig[] = [{ field: 'sales', aggregation: 'sum', showAs: 'percentOfParentRow' }];
    const built = buildPivotDisplayData(multiLevelRows, ['region', 'city'], [], vals, {
      valueKey: null,
      direction: 'desc',
      rowSorts: {
        region: { mode: 'label', direction: 'asc' },
        city: { mode: 'label', direction: 'asc' }
      }
    });
    const data = applyShowValuesAs(built, vals, ['region', 'city']);
    // East subtotal = 100 out of 300; Albany = 20/100 = 0.2, Boston = 80/100 = 0.8
    expect(data.rowGroups[0].subtotals[0]).toBeCloseTo(100 / 300);
    expect(data.rowGroups[0].children[0].values[0]).toBeCloseTo(0.2);
    expect(data.rowGroups[0].children[1].values[0]).toBeCloseTo(0.8);
  });

  it('computes Running Total, Diff From Prev, % Diff From Prev, and Rank', () => {
    const running = runShowAs('runningTotal');
    expect(running.rowGroups[0].values).toEqual([25, 75, 100]);
    expect(running.rowGroups[1].values).toEqual([125, 275, 400]);

    const diff = runShowAs('diffFromPrev');
    expect(diff.rowGroups[0].values).toEqual([null, null, null]);
    expect(diff.rowGroups[1].values).toEqual([75, 125, 200]);

    const pctDiff = runShowAs('pctDiffFromPrev');
    expect(pctDiff.rowGroups[0].values).toEqual([null, null, null]);
    expect(pctDiff.rowGroups[1].values[0]).toBeCloseTo(3); // (100-25)/25

    const rank = runShowAs('rank');
    expect(rank.rowGroups[0].values).toEqual([2, 2, 2]);
    expect(rank.rowGroups[1].values).toEqual([1, 1, 1]);
    expect(rank.grandTotal).toEqual([null, null, null]);
  });
});

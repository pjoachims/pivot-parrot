/**
 * Client-side "Show Values As" transformations (Excel PivotTable value calculations).
 *
 * Runs purely over the already-populated pivot display tree in <1 ms — zero
 * additional SQL queries!
 */

import type { ShowValuesAs, ValueConfig, ValueFormat } from '../models/types';
import { SIGMA_VALUES_ID } from '../models/types';
import { toMetricKey } from './utils';
import type { PivotDisplayData } from './index';

export interface ShowValuesAsOption {
  value: ShowValuesAs;
  label: string;
  shortLabel: string;
}

export const SHOW_VALUES_AS_OPTIONS: ShowValuesAsOption[] = [
  { value: 'normal', label: 'No Calculation', shortLabel: '' },
  { value: 'percentOfGrandTotal', label: '% of Grand Total', shortLabel: '% of Total' },
  { value: 'percentOfRowTotal', label: '% of Row Total', shortLabel: '% of Row' },
  { value: 'percentOfColumnTotal', label: '% of Column Total', shortLabel: '% of Col' },
  { value: 'percentOfParentRow', label: '% of Parent Row', shortLabel: '% of Parent' },
  { value: 'runningTotal', label: 'Running Total', shortLabel: 'Running' },
  { value: 'diffFromPrev', label: 'Difference From Previous', shortLabel: 'Δ Prev' },
  { value: 'pctDiffFromPrev', label: '% Difference From Previous', shortLabel: '% Δ Prev' },
  { value: 'rank', label: 'Rank (Largest to Smallest)', shortLabel: 'Rank' }
];

export function isPercentShowAs(showAs?: ShowValuesAs): boolean {
  return (
    showAs === 'percentOfGrandTotal' ||
    showAs === 'percentOfRowTotal' ||
    showAs === 'percentOfColumnTotal' ||
    showAs === 'percentOfParentRow' ||
    showAs === 'pctDiffFromPrev'
  );
}

export function showValuesAsShortLabel(showAs?: ShowValuesAs): string {
  if (!showAs || showAs === 'normal') return '';
  return SHOW_VALUES_AS_OPTIONS.find(o => o.value === showAs)?.shortLabel ?? '';
}

/** Override number format for Show Values As modes that change unit (% or integer rank). */
export function resolveShowAsFormat(showAs: ShowValuesAs | undefined, baseFormat: ValueFormat | undefined): ValueFormat | undefined {
  if (!showAs || showAs === 'normal' || showAs === 'runningTotal' || showAs === 'diffFromPrev') {
    return baseFormat;
  }
  if (showAs === 'rank') {
    return { type: 'number', decimals: 0, useThousandSeparator: false };
  }
  if (isPercentShowAs(showAs)) {
    return {
      type: 'percentage',
      decimals: baseFormat?.type === 'percentage' ? (baseFormat.decimals ?? 1) : 1,
      useThousandSeparator: false
    };
  }
  return baseFormat;
}

function toFiniteNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function safeDivide(num: number | null, den: number | null): number | null {
  if (num === null || den === null || den === 0) return null;
  const r = num / den;
  return Number.isFinite(r) ? r : null;
}

/**
 * Apply client-side Show Values As calculations to a built PivotDisplayData.
 * Returns the original object untouched when every metric uses `'normal'`.
 */
export function applyShowValuesAs(
  displayData: PivotDisplayData,
  valueConfigs: ValueConfig[],
  rowFields: string[]
): PivotDisplayData {
  if (!valueConfigs?.length) return displayData;

  const showAsByMetric = new Map<string, ShowValuesAs>();
  let anyActive = false;
  for (const vc of valueConfigs) {
    if (vc.showAs && vc.showAs !== 'normal') {
      showAsByMetric.set(toMetricKey(vc), vc.showAs);
      anyActive = true;
    }
  }
  if (!anyActive) return displayData;

  const outline = displayData._columnOutline || [];
  const valuesInRows = Boolean(displayData.columnConfig.valuesInRows);
  const rowValuesIndex = rowFields.indexOf(SIGMA_VALUES_ID);

  // Locate Grand Total column indices:
  // - Values in columns: one Grand Total column per metric (col.path.length === 0 && col.metric === m)
  // - Values in rows: single Grand Total column (col.path.length === 0)
  const gtColIdxByMetric = new Map<string, number>();
  let gtColIdxForRows = -1;
  outline.forEach((col) => {
    if (col.path?.length === 0) {
      if (valuesInRows) {
        gtColIdxForRows = col.valueIndex;
      } else if (col.metric) {
        gtColIdxByMetric.set(col.metric, col.valueIndex);
      }
    }
  });

  // Extract Grand Total row values per metric (when valuesInRows) or flat array (values in columns)
  const gtRowByMetric = new Map<string, unknown[]>();
  const flatGtRow: unknown[] | null = !valuesInRows && Array.isArray(displayData.grandTotal)
    ? displayData.grandTotal
    : null;
  if (valuesInRows && Array.isArray(displayData.grandTotal)) {
    for (const gt of displayData.grandTotal) {
      if (gt?.metric && Array.isArray(gt.values)) {
        gtRowByMetric.set(gt.metric, gt.values);
      }
    }
  }

  const getGtRow = (rowMetric: string | null): unknown[] | null =>
    valuesInRows ? (rowMetric ? gtRowByMetric.get(rowMetric) ?? null : null) : flatGtRow;

  const getGtColIdx = (metricKey: string | null): number =>
    valuesInRows ? gtColIdxForRows : (metricKey ? gtColIdxByMetric.get(metricKey) ?? -1 : -1);

  /** Compute rank map (sibling index -> 1-based descending rank) for one column across siblings. */
  function computeRanks(siblings: any[], colIdx: number): Map<number, number> {
    const entries: Array<{ idx: number; val: number }> = [];
    siblings.forEach((node, idx) => {
      const arr = node.children?.length ? node.subtotals : node.values;
      const num = toFiniteNumber(arr?.[colIdx]);
      if (num !== null) entries.push({ idx, val: num });
    });
    entries.sort((a, b) => b.val - a.val);
    const ranks = new Map<number, number>();
    let prevVal: number | null = null;
    let prevRank = 0;
    entries.forEach((entry, pos) => {
      const rank = prevVal !== null && entry.val === prevVal ? prevRank : pos + 1;
      ranks.set(entry.idx, rank);
      prevVal = entry.val;
      prevRank = rank;
    });
    return ranks;
  }

  function transformArray(
    rawArr: unknown[] | null | undefined,
    rowMetric: string | null,
    parentRawArr: unknown[] | null,
    siblings: any[],
    siblingIdx: number,
    runningSums: number[],
    rankCache: Map<number, Map<number, number>>
  ): unknown[] | null | undefined {
    if (!rawArr) return rawArr;
    const gtRow = getGtRow(rowMetric);

    return rawArr.map((rawVal, colIdx) => {
      const metricKey = valuesInRows ? rowMetric : (outline[colIdx]?.metric ?? null);
      const mode = metricKey ? showAsByMetric.get(metricKey) : undefined;
      if (!mode || mode === 'normal') return rawVal;

      const num = toFiniteNumber(rawVal);
      if (num === null) return null;

      switch (mode) {
        case 'percentOfGrandTotal': {
          const gtColIdx = getGtColIdx(metricKey);
          const denom = gtColIdx >= 0 ? toFiniteNumber(gtRow?.[gtColIdx]) : toFiniteNumber(gtRow?.[colIdx]);
          return safeDivide(num, denom);
        }
        case 'percentOfRowTotal': {
          const gtColIdx = getGtColIdx(metricKey);
          const denom = gtColIdx >= 0 ? toFiniteNumber(rawArr[gtColIdx]) : num;
          return safeDivide(num, denom);
        }
        case 'percentOfColumnTotal': {
          const denom = toFiniteNumber(gtRow?.[colIdx]);
          return safeDivide(num, denom);
        }
        case 'percentOfParentRow': {
          const denom = parentRawArr ? toFiniteNumber(parentRawArr[colIdx]) : toFiniteNumber(gtRow?.[colIdx]);
          return safeDivide(num, denom);
        }
        case 'runningTotal': {
          runningSums[colIdx] = (runningSums[colIdx] ?? 0) + num;
          return runningSums[colIdx];
        }
        case 'diffFromPrev':
        case 'pctDiffFromPrev': {
          if (siblingIdx === 0) return null;
          const prevNode = siblings[siblingIdx - 1];
          const prevArr = prevNode.children?.length ? prevNode.subtotals : prevNode.values;
          const prevNum = toFiniteNumber(prevArr?.[colIdx]);
          if (prevNum === null) return null;
          const diff = num - prevNum;
          return mode === 'diffFromPrev' ? diff : safeDivide(diff, Math.abs(prevNum));
        }
        case 'rank': {
          let ranks = rankCache.get(colIdx);
          if (!ranks) {
            ranks = computeRanks(siblings, colIdx);
            rankCache.set(colIdx, ranks);
          }
          return ranks.get(siblingIdx) ?? null;
        }
        default:
          return rawVal;
      }
    });
  }

  function transformLevel(siblings: any[], parentRawArr: unknown[] | null): any[] {
    const runningSums: number[] = [];
    const rankCache = new Map<number, Map<number, number>>();

    return siblings.map((node, idx) => {
      const hasKids = Boolean(node.children && node.children.length > 0);
      const rowMetric = valuesInRows && rowValuesIndex >= 0 && node.path?.length > rowValuesIndex
        ? String(node.path[rowValuesIndex])
        : null;
      const ownRawArr = hasKids ? node.subtotals : node.values;
      const transformedArr = transformArray(ownRawArr, rowMetric, parentRawArr, siblings, idx, runningSums, rankCache);

      const nextChildren = hasKids
        ? transformLevel(node.children, ownRawArr ?? parentRawArr)
        : node.children;

      return {
        ...node,
        ...(hasKids ? { subtotals: transformedArr } : { values: transformedArr }),
        children: nextChildren
      };
    });
  }

  const nextRowGroups = transformLevel(displayData.rowGroups, null);

  // Transform Grand Total row(s)
  let nextGrandTotal = displayData.grandTotal;
  if (displayData.grandTotal) {
    const transformGtValues = (gtArr: unknown[], rowMetric: string | null) =>
      gtArr.map((rawVal, colIdx) => {
        const metricKey = valuesInRows ? rowMetric : (outline[colIdx]?.metric ?? null);
        const mode = metricKey ? showAsByMetric.get(metricKey) : undefined;
        if (!mode || mode === 'normal') return rawVal;
        const num = toFiniteNumber(rawVal);
        if (num === null) return null;
        switch (mode) {
          case 'percentOfGrandTotal': {
            const gtColIdx = getGtColIdx(metricKey);
            const denom = gtColIdx >= 0 ? toFiniteNumber(gtArr[gtColIdx]) : num;
            return safeDivide(num, denom);
          }
          case 'percentOfRowTotal': {
            const gtColIdx = getGtColIdx(metricKey);
            const denom = gtColIdx >= 0 ? toFiniteNumber(gtArr[gtColIdx]) : num;
            return safeDivide(num, denom);
          }
          case 'percentOfColumnTotal':
          case 'percentOfParentRow':
            return num === 0 ? null : 1;
          case 'runningTotal':
            return num;
          case 'diffFromPrev':
          case 'pctDiffFromPrev':
          case 'rank':
            return null;
          default:
            return rawVal;
        }
      });

    if (valuesInRows && Array.isArray(displayData.grandTotal)) {
      nextGrandTotal = displayData.grandTotal.map((gt: any) => ({
        ...gt,
        values: transformGtValues(gt.values, gt.metric)
      }));
    } else if (Array.isArray(displayData.grandTotal)) {
      nextGrandTotal = transformGtValues(displayData.grandTotal, null);
    }
  }

  return {
    ...displayData,
    rowGroups: nextRowGroups,
    grandTotal: nextGrandTotal
  };
}

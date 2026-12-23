import { useState, useCallback, useEffect, useMemo } from 'react';

export interface CellCoord {
  row: number;
  col: number;
}

export interface SelectionBounds {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export interface RangeStats {
  cells: number;
  count: number;
  numbers: number;
  sum: number;
  average: number | null;
  min: number | null;
  max: number | null;
}

export interface CellValueLookup {
  raw: unknown;
  formatted: string;
}

/**
 * Excel-style rectangular cell range selection for PivotDisplay,
 * with live summary stats (Count / Sum / Avg / Min / Max) and
 * rich HTML + TSV clipboard copy (Cmd/Ctrl+C).
 */
export function useTableSelection(
  getCell: (row: number, col: number) => CellValueLookup,
  rowCount: number,
  colCount: number
) {
  const [anchor, setAnchor] = useState<CellCoord | null>(null);
  const [focus, setFocus] = useState<CellCoord | null>(null);
  const [dragging, setDragging] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);

  // Clear selection when grid dimensions shrink past selection
  useEffect(() => {
    setAnchor(null);
    setFocus(null);
    setDragging(false);
  }, [rowCount, colCount]);

  useEffect(() => {
    if (!dragging) return;
    const onMouseUp = () => setDragging(false);
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [dragging]);

  const bounds: SelectionBounds | null = useMemo(() => {
    if (!anchor || !focus) return null;
    return {
      r0: Math.min(anchor.row, focus.row),
      r1: Math.max(anchor.row, focus.row),
      c0: Math.min(anchor.col, focus.col),
      c1: Math.max(anchor.col, focus.col)
    };
  }, [anchor, focus]);

  const handleCellMouseDown = useCallback((row: number, col: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (e.shiftKey && anchor) {
      e.preventDefault();
      setFocus({ row, col });
      return;
    }
    setAnchor({ row, col });
    setFocus({ row, col });
    setDragging(true);
  }, [anchor]);

  const handleCellMouseEnter = useCallback((row: number, col: number) => {
    if (!dragging) return;
    setFocus({ row, col });
  }, [dragging]);

  const clearSelection = useCallback(() => {
    setAnchor(null);
    setFocus(null);
    setDragging(false);
  }, []);

  const stats: RangeStats | null = useMemo(() => {
    if (!bounds) return null;
    const cells = (bounds.r1 - bounds.r0 + 1) * (bounds.c1 - bounds.c0 + 1);
    let count = 0;
    let numbers = 0;
    let sum = 0;
    let min: number | null = null;
    let max: number | null = null;

    for (let r = bounds.r0; r <= bounds.r1; r++) {
      for (let c = bounds.c0; c <= bounds.c1; c++) {
        const { raw, formatted } = getCell(r, c);
        if (raw === null || raw === undefined || raw === '') {
          if (formatted) count++;
          continue;
        }
        count++;
        const n = typeof raw === 'number' ? raw : typeof raw === 'bigint' ? Number(raw) : Number(raw);
        if (Number.isFinite(n)) {
          numbers++;
          sum += n;
          if (min === null || n < min) min = n;
          if (max === null || n > max) max = n;
        }
      }
    }
    return {
      cells,
      count,
      numbers,
      sum,
      average: numbers > 0 ? sum / numbers : null,
      min,
      max
    };
  }, [bounds, getCell]);

  const copySelection = useCallback(async () => {
    if (!bounds) return false;
    const plainLines: string[] = [];
    const htmlRows: string[] = [];

    for (let r = bounds.r0; r <= bounds.r1; r++) {
      const plainCols: string[] = [];
      const htmlCols: string[] = [];
      for (let c = bounds.c0; c <= bounds.c1; c++) {
        const { raw, formatted } = getCell(r, c);
        const plain = raw === null || raw === undefined ? '' : String(raw);
        plainCols.push(plain);
        const escaped = (formatted || plain)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        htmlCols.push(`<td style="text-align:right;padding:2px 6px;border:1px solid #d1d5db;">${escaped}</td>`);
      }
      plainLines.push(plainCols.join('\t'));
      htmlRows.push(`<tr>${htmlCols.join('')}</tr>`);
    }

    const plainText = plainLines.join('\n');
    const htmlText = `<table style="border-collapse:collapse;font-family:sans-serif;font-size:12px;"><tbody>${htmlRows.join('')}</tbody></table>`;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/plain': new Blob([plainText], { type: 'text/plain' }),
              'text/html': new Blob([htmlText], { type: 'text/html' })
            })
          ]);
        } else if (navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(plainText);
        }
      }
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 1400);
      return true;
    } catch {
      return false;
    }
  }, [bounds, getCell]);

  // Global keyboard shortcuts while selection is active: Cmd/Ctrl+C copies, Escape clears
  useEffect(() => {
    if (!bounds) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
        return;
      }
      if (e.key === 'Escape') {
        clearSelection();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        // Only intercept if user didn't drag-select arbitrary page text
        const selText = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
        if (!selText) {
          e.preventDefault();
          void copySelection();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bounds, clearSelection, copySelection]);

  return {
    bounds,
    stats,
    copiedNotice,
    handleCellMouseDown,
    handleCellMouseEnter,
    clearSelection,
    copySelection
  };
}

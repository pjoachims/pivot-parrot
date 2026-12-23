import React, { useState, useEffect, useMemo, useRef } from 'react';
import { usePivotStore } from '../../application/state/store';
import { useClickOutside } from '../shared/useClickOutside';
import { useFixedPosition } from '../shared/useFixedPosition';
import { Icon } from '../shared/Icon';
import { fieldDisplayName } from '../../domain/field/fieldDisplayName';
import { toMetricKey, toMetricLabel } from '../../domain/pivot/utils';
import { getFieldById } from '../../application/utils/getFieldById';
import { buildFieldItemFilters, buildWhereCondition } from '../../domain/query/sql/sql-builder';
import { resolveFieldExpr } from '../../domain/field/resolveFieldExpr';
import { compareMembers } from '../../domain/pivot/columnBuilder';
import { SIGMA_VALUES_ID, type FieldSort, type Filter, type PrimitiveValue } from '../../domain/models/types';

export interface HeaderFieldMenuProps {
  /** One or more field IDs (e.g. a single field in Outline/Tabular, or all row fields in Compact). */
  fieldIds: string[];
  /** Initially active field ID. */
  initialFieldId?: string;
  axis: 'row' | 'col';
  anchorRect: { left: number; top: number; bottom: number; right: number };
  config: any;
  availableFields: any[];
  cubeResults: any[] | null;
  dataEngine: any;
  onClose: () => void;
}

function normalizeDisplay(v: unknown): string {
  if (v === null || v === undefined || v === '' || v === '(null)') return '(Blank)';
  return String(v);
}

export function HeaderFieldMenu({
  fieldIds,
  initialFieldId,
  axis,
  anchorRect,
  config,
  availableFields,
  cubeResults,
  dataEngine,
  onClose
}: HeaderFieldMenuProps) {
  const realFieldIds = useMemo(() => fieldIds.filter(f => f !== SIGMA_VALUES_ID), [fieldIds]);
  const [activeFieldId, setActiveFieldId] = useState<string>(
    initialFieldId && realFieldIds.includes(initialFieldId) ? initialFieldId : (realFieldIds[0] || '')
  );

  const sortConfig = usePivotStore(s => s.sortConfig);
  const setRowFieldSort = usePivotStore(s => s.setRowFieldSort);
  const setColFieldSort = usePivotStore(s => s.setColFieldSort);
  const uniqueValuesCache = usePivotStore(s => s.uniqueValuesCache);
  const cacheUniqueValues = usePivotStore(s => s.cacheUniqueValues);
  const handleApplyFilter = usePivotStore(s => s.handleApplyFilter);
  const handleRemoveFilter = usePivotStore(s => s.handleRemoveFilter);
  const setFilterDialog = usePivotStore(s => s.setFilterDialog);

  const menuRef = useRef<HTMLDivElement>(null);
  useClickOutside(menuRef, onClose);
  useFixedPosition(menuRef, anchorRect.left, anchorRect.bottom + 4, true);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const currentSort: FieldSort | undefined = axis === 'row'
    ? sortConfig.rowSorts?.[activeFieldId]
    : sortConfig.colSorts?.[activeFieldId];

  const existingFilter: Filter | undefined = (config?.filters || []).find((f: Filter) => f.field === activeFieldId);

  const setFieldSort = (sort: FieldSort | null) => {
    if (axis === 'row') setRowFieldSort(activeFieldId, sort);
    else setColFieldSort(activeFieldId, sort);
  };

  // Value metrics available for "Sort by Value"
  const valueMetrics = useMemo(() => {
    return (config?.values || []).map((v: any) => ({
      key: toMetricKey(v),
      label: toMetricLabel(v)
    }));
  }, [config?.values]);

  const [selectedMetricKey, setSelectedMetricKey] = useState<string>(
    () => (currentSort?.mode === 'value' && currentSort.valueKey) || valueMetrics[0]?.key || ''
  );

  useEffect(() => {
    if (currentSort?.mode === 'value' && currentSort.valueKey) {
      setSelectedMetricKey(currentSort.valueKey);
    } else if (valueMetrics.length > 0 && !valueMetrics.some(m => m.key === selectedMetricKey)) {
      setSelectedMetricKey(valueMetrics[0].key);
    }
  }, [activeFieldId, currentSort, valueMetrics, selectedMetricKey]);

  // Unique values state for inline checklist filter
  const [searchTerm, setSearchTerm] = useState('');
  const [loadingValues, setLoadingValues] = useState(false);
  const [fetchedValues, setFetchedValues] = useState<PrimitiveValue[] | null>(null);
  const [truncated, setTruncated] = useState(false);

  // Fallback unique values extracted from current cubeResults (instant even without engine)
  const cubeUniqueValues = useMemo<PrimitiveValue[]>(() => {
    if (!cubeResults?.length || !activeFieldId) return [];
    const seen = new Map<string, PrimitiveValue>();
    const groupCol = `_grouping_${activeFieldId}`;
    for (const row of cubeResults) {
      if (groupCol in row && Number(row[groupCol]) === 1) continue;
      if (!(activeFieldId in row)) continue;
      const val = row[activeFieldId];
      const key = val === null || val === undefined ? '__NULL__' : String(val);
      if (!seen.has(key)) seen.set(key, val as PrimitiveValue);
    }
    return Array.from(seen.values()).sort((a, b) => compareMembers(a, b, 'asc'));
  }, [cubeResults, activeFieldId]);

  const cached = uniqueValuesCache[activeFieldId];

  // Auto-fetch full unique values from engine when opening (so excluded items also appear!)
  useEffect(() => {
    setSearchTerm('');
    setFetchedValues(null);
    setTruncated(false);
    if (!activeFieldId || cached || !dataEngine || typeof dataEngine.getUniqueValues !== 'function') return;

    let cancelled = false;
    setLoadingValues(true);
    (async () => {
      try {
        const dialect = dataEngine.getDialect?.();
        const otherFilters = (config?.filters || []).filter((f: Filter) => f.field !== activeFieldId);
        const whereClause = otherFilters.length > 0 && dialect
          ? buildWhereCondition(buildFieldItemFilters(otherFilters, dialect, availableFields, config), dialect, availableFields, config)
          : undefined;
        const fieldItem = getFieldById(activeFieldId, availableFields, config);
        const expr = dialect ? resolveFieldExpr(activeFieldId, availableFields, config, dialect) : undefined;
        const result = await dataEngine.getUniqueValues(
          activeFieldId,
          undefined,
          whereClause,
          undefined,
          null,
          expr,
          fieldItem?.dtype
        );
        if (cancelled) return;
        const sorted = [...(result?.values || [])].sort((a, b) => compareMembers(a, b, 'asc'));
        setFetchedValues(sorted);
        setTruncated(Boolean(result?.truncated));
        if (otherFilters.length === 0) {
          cacheUniqueValues(activeFieldId, { values: sorted, truncated: Boolean(result?.truncated) });
        }
      } catch {
        // Fall back silently to cubeUniqueValues
      } finally {
        if (!cancelled) setLoadingValues(false);
      }
    })();

    return () => { cancelled = true; };
  }, [activeFieldId]); // eslint-disable-line react-hooks/exhaustive-deps

  const allValues = useMemo<PrimitiveValue[]>(() => {
    const base = fetchedValues ?? cached?.values ?? cubeUniqueValues;
    const extras: PrimitiveValue[] = [];
    if (existingFilter?.type === 'one_of' && Array.isArray(existingFilter.selectedValues)) {
      extras.push(...existingFilter.selectedValues);
    } else if (existingFilter?.type === 'equal' && existingFilter.value !== undefined) {
      extras.push(existingFilter.value);
    }
    const map = new Map<string, PrimitiveValue>();
    for (const v of [...base, ...extras]) {
      const k = v === null || v === undefined ? '__NULL__' : String(v);
      if (!map.has(k)) map.set(k, v);
    }
    return Array.from(map.values()).sort((a, b) => compareMembers(a, b, 'asc'));
  }, [fetchedValues, cached, cubeUniqueValues, existingFilter]);

  // Checked state: Set of stringified keys
  const keyOf = (v: PrimitiveValue) => (v === null || v === undefined ? '__NULL__' : String(v));

  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(() => new Set());
  const [filterDirty, setFilterDirty] = useState(false);

  // Sync checked state whenever activeFieldId or allValues finishes loading (if user hasn't edited yet)
  useEffect(() => {
    setFilterDirty(false);
  }, [activeFieldId]);

  useEffect(() => {
    if (filterDirty) return;
    if (!existingFilter) {
      setCheckedKeys(new Set(allValues.map(keyOf)));
    } else if (existingFilter.type === 'one_of' && Array.isArray(existingFilter.selectedValues)) {
      const selSet = new Set(existingFilter.selectedValues.map(keyOf));
      if (existingFilter.isNot) {
        setCheckedKeys(new Set(allValues.map(keyOf).filter(k => !selSet.has(k))));
      } else {
        setCheckedKeys(selSet);
      }
    } else if (existingFilter.type === 'equal' && existingFilter.value !== undefined) {
      const targetKey = keyOf(existingFilter.value);
      if (existingFilter.isNot) {
        setCheckedKeys(new Set(allValues.map(keyOf).filter(k => k !== targetKey)));
      } else {
        setCheckedKeys(new Set([targetKey]));
      }
    } else {
      // Non-list filter (contains, between, relative_date, etc.) — default all checked until user edits
      setCheckedKeys(new Set(allValues.map(keyOf)));
    }
  }, [activeFieldId, allValues, existingFilter, filterDirty]);

  const filteredValues = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return allValues;
    return allValues.filter(v => normalizeDisplay(v).toLowerCase().includes(q));
  }, [allValues, searchTerm]);

  const displayedValues = filteredValues.slice(0, 150);

  const toggleItem = (v: PrimitiveValue) => {
    const k = keyOf(v);
    setFilterDirty(true);
    setCheckedKeys(prev => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const handleSelectAll = () => {
    setFilterDirty(true);
    setCheckedKeys(prev => {
      const next = new Set(prev);
      filteredValues.forEach(v => next.add(keyOf(v)));
      return next;
    });
  };

  const handleClearVisible = () => {
    setFilterDirty(true);
    setCheckedKeys(prev => {
      const next = new Set(prev);
      filteredValues.forEach(v => next.delete(keyOf(v)));
      return next;
    });
  };

  const handleApplyChecklist = () => {
    if (!activeFieldId) return;
    const allChecked = allValues.length > 0 && allValues.every(v => checkedKeys.has(keyOf(v)));
    if (allChecked) {
      if (existingFilter) handleRemoveFilter(activeFieldId);
      onClose();
      return;
    }
    const selected = allValues.filter(v => checkedKeys.has(keyOf(v)));
    const unchecked = allValues.filter(v => !checkedKeys.has(keyOf(v)));

    // Compact representation: if user excluded just 1-2 items from a large list, use isNot: true!
    const useNot = !truncated && unchecked.length > 0 && unchecked.length < selected.length && selected.length > 3;
    const filter: Filter = useNot
      ? { field: activeFieldId, type: 'one_of', selectedValues: unchecked, isNot: true }
      : { field: activeFieldId, type: 'one_of', selectedValues: selected, isNot: false };
    handleApplyFilter(filter);
    onClose();
  };

  const handleOpenAdvancedFilter = () => {
    const fieldItem = getFieldById(activeFieldId, availableFields, config) ?? {
      id: activeFieldId,
      name: activeFieldId,
      dtype: 'utf8',
      kind: 'base_field'
    };
    setFilterDialog({
      field: fieldItem as any,
      existingFilter: existingFilter || null,
      anchorFieldId: activeFieldId
    });
    onClose();
  };

  if (!activeFieldId) return null;

  const displayName = fieldDisplayName(activeFieldId, config, availableFields);
  const allVisibleChecked = filteredValues.length > 0 && filteredValues.every(v => checkedKeys.has(keyOf(v)));
  const checkedCount = allValues.filter(v => checkedKeys.has(keyOf(v))).length;

  return (
    <div
      ref={menuRef}
      role="dialog"
      aria-label={`Sort and filter ${displayName}`}
      className="pp-menu pp-header-field-menu"
      style={{
        position: 'fixed',
        left: `${anchorRect.left}px`,
        top: `${anchorRect.bottom + 4}px`,
        zIndex: 'var(--z-popover)' as any,
        width: '272px',
        padding: 0
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Multi-field selector tabs (Compact layout corner header) */}
      {realFieldIds.length > 1 && (
        <div style={{
          display: 'flex',
          gap: '4px',
          padding: '6px 8px',
          borderBottom: '1px solid var(--border-color-light)',
          overflowX: 'auto',
          background: 'var(--surface-subtle)'
        }}>
          {realFieldIds.map(fid => {
            const active = fid === activeFieldId;
            const hasF = (config?.filters || []).some((f: Filter) => f.field === fid);
            return (
              <button
                key={fid}
                type="button"
                className="pp-btn pp-btn--sm"
                aria-pressed={active}
                onClick={() => setActiveFieldId(fid)}
                style={{
                  height: '22px',
                  padding: '0 7px',
                  fontSize: 'var(--text-xs)',
                  ...(hasF && !active ? { borderColor: 'var(--color-accent)', color: 'var(--color-accent)' } : {})
                }}
              >
                {fieldDisplayName(fid, config, availableFields)}
              </button>
            );
          })}
        </div>
      )}

      {/* Sort section */}
      <div style={{ padding: '6px 0', borderBottom: '1px solid var(--border-color-light)' }}>
        <div className="pp-menu-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>Sort: {displayName}</span>
          {currentSort && (
            <button
              type="button"
              className="pp-btn pp-btn--quiet pp-btn--sm"
              style={{ height: '18px', padding: '0 4px', fontSize: 'var(--text-xs)' }}
              onClick={() => { setFieldSort(null); onClose(); }}
            >
              Clear
            </button>
          )}
        </div>
        <button
          type="button"
          className="pp-menu-item"
          role="menuitemradio"
          aria-checked={currentSort?.mode === 'label' && currentSort.direction === 'asc'}
          onClick={() => { setFieldSort({ mode: 'label', direction: 'asc' }); onClose(); }}
        >
          <span className="pp-menu-check" style={{ visibility: currentSort?.mode === 'label' && currentSort.direction === 'asc' ? 'visible' : 'hidden' }}>
            <Icon name="check" />
          </span>
          <span>Sort A → Z</span>
        </button>
        <button
          type="button"
          className="pp-menu-item"
          role="menuitemradio"
          aria-checked={currentSort?.mode === 'label' && currentSort.direction === 'desc'}
          onClick={() => { setFieldSort({ mode: 'label', direction: 'desc' }); onClose(); }}
        >
          <span className="pp-menu-check" style={{ visibility: currentSort?.mode === 'label' && currentSort.direction === 'desc' ? 'visible' : 'hidden' }}>
            <Icon name="check" />
          </span>
          <span>Sort Z → A</span>
        </button>

        {valueMetrics.length > 0 && (
          <div style={{ padding: '4px var(--space-3) 2px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <select
                aria-label="Sort metric"
                className="pp-select pp-select--sm"
                value={selectedMetricKey}
                onChange={(e) => setSelectedMetricKey(e.target.value)}
                style={{ flex: 1 }}
              >
                {valueMetrics.map(m => (
                  <option key={m.key} value={m.key}>{m.label}</option>
                ))}
              </select>
              <button
                type="button"
                className="pp-btn pp-btn--sm"
                title="Sort highest to lowest"
                aria-pressed={currentSort?.mode === 'value' && currentSort.valueKey === selectedMetricKey && currentSort.direction === 'desc'}
                onClick={() => {
                  if (selectedMetricKey) {
                    setFieldSort({ mode: 'value', direction: 'desc', valueKey: selectedMetricKey });
                    onClose();
                  }
                }}
              >
                ↓
              </button>
              <button
                type="button"
                className="pp-btn pp-btn--sm"
                title="Sort lowest to highest"
                aria-pressed={currentSort?.mode === 'value' && currentSort.valueKey === selectedMetricKey && currentSort.direction === 'asc'}
                onClick={() => {
                  if (selectedMetricKey) {
                    setFieldSort({ mode: 'value', direction: 'asc', valueKey: selectedMetricKey });
                    onClose();
                  }
                }}
              >
                ↑
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Filter section */}
      <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="pp-section-title">Filter Items</span>
          <div style={{ display: 'flex', gap: '4px' }}>
            {existingFilter && (
              <button
                type="button"
                className="pp-btn pp-btn--quiet pp-btn--sm"
                style={{ height: '20px', padding: '0 4px', fontSize: 'var(--text-xs)', color: 'var(--color-error)' }}
                onClick={() => { handleRemoveFilter(activeFieldId); onClose(); }}
              >
                Clear
              </button>
            )}
            <button
              type="button"
              className="pp-btn pp-btn--quiet pp-btn--sm"
              style={{ height: '20px', padding: '0 4px', fontSize: 'var(--text-xs)' }}
              onClick={handleOpenAdvancedFilter}
              title="Open full filter dialog (Between, Contains, Relative Date, Regex)"
            >
              Advanced…
            </button>
          </div>
        </div>

        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search items…"
          aria-label={`Search ${displayName} items`}
          className="pp-input pp-input--sm"
          autoFocus
        />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
          <span>{checkedCount}/{allValues.length} selected</span>
          <span style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              className="pp-btn pp-btn--quiet pp-btn--sm"
              style={{ height: '18px', padding: '0 3px', fontSize: 'var(--text-xs)' }}
              disabled={allVisibleChecked}
              onClick={handleSelectAll}
            >
              All
            </button>
            <button
              type="button"
              className="pp-btn pp-btn--quiet pp-btn--sm"
              style={{ height: '18px', padding: '0 3px', fontSize: 'var(--text-xs)' }}
              onClick={handleClearVisible}
            >
              None
            </button>
          </span>
        </div>

        <div style={{
          maxHeight: '180px',
          overflowY: 'auto',
          border: '1px solid var(--border-color-light)',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--surface-bg)'
        }}>
          {loadingValues && allValues.length === 0 ? (
            <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>
              <span className="pp-spinner" style={{ verticalAlign: 'middle', marginRight: '6px' }} />
              Loading values…
            </div>
          ) : displayedValues.length === 0 ? (
            <div style={{ padding: '12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>
              No matching items
            </div>
          ) : (
            displayedValues.map((val, idx) => {
              const k = keyOf(val);
              const isChecked = checkedKeys.has(k);
              return (
                <label
                  key={`${k}-${idx}`}
                  className="pp-check pp-row-hover"
                  style={{
                    display: 'flex',
                    padding: '2px 8px',
                    minHeight: '22px',
                    borderBottom: '1px solid var(--border-color-light)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleItem(val)}
                  />
                  <span className="pp-truncate">{normalizeDisplay(val)}</span>
                </label>
              );
            })
          )}
          {filteredValues.length > displayedValues.length && (
            <div style={{ padding: '4px 8px', fontSize: 'var(--text-xs)', color: 'var(--text-muted)', background: 'var(--surface-subtle)' }}>
              Showing {displayedValues.length} of {filteredValues.length} — type to filter
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px', paddingTop: '2px' }}>
          <button type="button" className="pp-btn pp-btn--sm" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="pp-btn pp-btn--primary pp-btn--sm"
            disabled={filterDirty && checkedCount === 0}
            onClick={handleApplyChecklist}
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}

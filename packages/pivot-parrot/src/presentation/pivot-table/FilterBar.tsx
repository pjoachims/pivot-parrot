import React from 'react';
import { Icon } from '../shared/Icon';
import { fieldDisplayName } from '../../domain/field/fieldDisplayName';
import { hasFilterValue, relativeDateLabel } from '../../domain/query/sql/filters';
import type { Filter } from '../../domain/models/types';

interface FilterBarProps {
  filters: Filter[];
  config: any;
  availableFields: any[];
  onEditFilter: (fieldId: string, anchorRect: DOMRect) => void;
  onRemoveFilter: (fieldId: string) => void;
  onClearAll: () => void;
}

function summarizeFilter(filter: Filter): string {
  if (filter.isCustom || filter.type === 'custom_filter') return 'custom';
  if (filter.type === 'relative_date' && filter.relative) {
    return relativeDateLabel(filter.relative, filter.isNot);
  }
  if (filter.type === 'null') {
    return filter.isNot ? 'is not blank' : 'is blank';
  }
  if (filter.type === 'one_of' && Array.isArray(filter.selectedValues)) {
    const vals = filter.selectedValues.map(v => (v === null || v === undefined || v === '' ? '(Blank)' : String(v)));
    const prefix = filter.isNot ? '≠ ' : '';
    if (vals.length <= 2) return `${prefix}${vals.join(', ')}`;
    return `${prefix}${vals.slice(0, 2).join(', ')} +${vals.length - 2}`;
  }
  if (filter.type === 'between') {
    return `${filter.betweenStart ?? ''} – ${filter.betweenEnd ?? ''}`;
  }
  const opMap: Record<string, string> = {
    equal: filter.isNot ? '≠' : '=',
    contains: filter.isNot ? '!contains' : 'contains',
    starts_with: filter.isNot ? '!starts' : 'starts',
    ends_with: filter.isNot ? '!ends' : 'ends',
    greater: '>',
    greater_equal: '≥',
    less: '<',
    less_equal: '≤',
    regex: '~'
  };
  const op = opMap[filter.type] ?? filter.type;
  return `${op} ${filter.value ?? ''}`.trim();
}

/**
 * Compact inline active-filter bar shown directly above the pivot grid when
 * one or more filters are active (Excel Report Filter strip).
 */
export function FilterBar({
  filters,
  config,
  availableFields,
  onEditFilter,
  onRemoveFilter,
  onClearAll
}: FilterBarProps) {
  const active = (filters || []).filter(f => f.isCustom || f.type === 'custom_filter' || hasFilterValue(f));
  if (active.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Active filters"
      className="pp-filter-bar"
    >
      <span className="pp-filter-bar__icon" title="Active filters">
        <Icon name="filter" />
      </span>
      <div className="pp-filter-bar__pills">
        {active.map(filter => {
          const name = fieldDisplayName(filter.field, config, availableFields);
          const summary = summarizeFilter(filter);
          return (
            <span key={filter.field} className="pp-filter-pill">
              <button
                type="button"
                className="pp-filter-pill__btn"
                title={`Edit filter on ${name}`}
                onClick={(e) => onEditFilter(filter.field, e.currentTarget.getBoundingClientRect())}
              >
                <span className="pp-filter-pill__name">{name}</span>
                {summary && <span className="pp-filter-pill__val">{summary}</span>}
              </button>
              <button
                type="button"
                className="pp-filter-pill__remove"
                aria-label={`Remove filter on ${name}`}
                title={`Remove filter on ${name}`}
                onClick={() => onRemoveFilter(filter.field)}
              >
                <Icon name="x" style={{ width: 11, height: 11 }} />
              </button>
            </span>
          );
        })}
      </div>
      {active.length > 1 && (
        <button
          type="button"
          className="pp-btn pp-btn--quiet pp-btn--sm"
          style={{ height: '20px', padding: '0 6px', fontSize: 'var(--text-xs)', flexShrink: 0 }}
          onClick={onClearAll}
        >
          Clear all
        </button>
      )}
    </div>
  );
}

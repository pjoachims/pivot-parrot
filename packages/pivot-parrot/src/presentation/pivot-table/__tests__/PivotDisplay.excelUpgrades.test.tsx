import React from 'react';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import PivotDisplay from '../PivotDisplay';
import { createPivotStore, PivotStoreContext, usePivotStore } from '../../../application/state/store';
import { buildPivotDisplayData } from '../../../domain/pivot';

// Give virtualized table a viewport in jsdom
const sizes = { offsetHeight: 800, offsetWidth: 1200 };
const saved: Record<string, PropertyDescriptor | undefined> = {};
beforeAll(() => {
  for (const [prop, value] of Object.entries(sizes)) {
    saved[prop] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
});
afterAll(() => {
  for (const [prop, descriptor] of Object.entries(saved)) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, prop, descriptor);
    else delete (HTMLElement.prototype as any)[prop];
  }
});

const g = (region: number, city: number) => ({ _grouping_region: region, _grouping_city: city });
const sqlRows: any[] = [
  { region: 'East', city: 'Boston', sum_sales: 100, ...g(0, 0) },
  { region: 'East', city: 'Albany', sum_sales: 40, ...g(0, 0) },
  { region: 'East', city: null, sum_sales: 140, ...g(0, 1) },
  { region: 'West', city: 'Seattle', sum_sales: 200, ...g(0, 0) },
  { region: 'West', city: null, sum_sales: 200, ...g(0, 1) },
  { region: null, city: null, sum_sales: 340, ...g(1, 1) }
];

function Harness({ onDrilldown }: { onDrilldown?: any }) {
  const config = usePivotStore(s => s.config);
  const sortConfig = usePivotStore(s => s.sortConfig);
  const data = buildPivotDisplayData(sqlRows, config.rows, config.columns, config.values, sortConfig);
  return (
    <PivotDisplay
      data={data}
      cubeResults={sqlRows}
      rowFields={config.rows}
      config={config}
      onDrilldown={onDrilldown || null}
    />
  );
}

function renderWithStore(initialConfig: any, onDrilldown?: any) {
  const store = createPivotStore(`excel-upgrades-${Math.random()}`);
  store.getState().setConfig(initialConfig);
  render(
    <PivotStoreContext.Provider value={{ store, instanceKey: 'excel-upgrades' }}>
      <Harness onDrilldown={onDrilldown} />
    </PivotStoreContext.Provider>
  );
  return store;
}

describe('Excel-grade PivotDisplay upgrades', () => {
  const baseConfig = {
    rows: ['region', 'city'],
    columns: [],
    values: [{ field: 'sales', aggregation: 'sum' }],
    filters: []
  };

  it('switches to Outline and Tabular multi-column layouts with Repeat Labels and bottom subtotals', () => {
    renderWithStore(baseConfig);

    // Open Layout menu in main Table view
    fireEvent.click(screen.getByRole('button', { name: 'Report layout' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Tabular/ }));

    // Dedicated row field headers exist
    expect(screen.getByRole('button', { name: 'Sort region by label' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort city by label' })).toBeInTheDocument();

    // Expand East -> tabular shows East on first child's row and "East Total" below children
    fireEvent.click(screen.getByRole('button', { name: 'Expand East' }));
    expect(screen.getByText('Boston')).toBeInTheDocument();
    expect(screen.getByText('Albany')).toBeInTheDocument();
    expect(screen.getByText('East Total')).toBeInTheDocument();

    // Toggle Repeat item labels
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Repeat item labels' }));
    expect(screen.getAllByText('East').length).toBeGreaterThanOrEqual(2);
  });

  it('supports clicking header filter & sort popover to sort by label Z→A and filter items', () => {
    const store = renderWithStore(baseConfig);

    // Switch to Outline to click the region column header directly
    act(() => {
      store.getState().setSheetLayout({ form: 'outline', repeatLabels: false });
    });

    // Open header popover for region
    fireEvent.click(screen.getByRole('button', { name: 'Sort and filter region' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Sort Z → A' }));
    expect(store.getState().sortConfig.rowSorts?.region).toEqual({ mode: 'label', direction: 'desc' });

    // Re-open header popover and uncheck West -> Apply
    fireEvent.click(screen.getByRole('button', { name: 'Sort and filter region' }));
    const dialog = screen.getByRole('dialog', { name: 'Sort and filter region' });
    const westCheckbox = within(dialog).getByLabelText('West');
    fireEvent.click(westCheckbox);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(store.getState().config.filters).toEqual([
      expect.objectContaining({ field: 'region', type: 'one_of', selectedValues: ['East'], isNot: false })
    ]);

    // Inline active filter bar renders pill & removes filter on X click
    expect(screen.getByRole('region', { name: 'Active filters' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter on region' }));
    expect(store.getState().config.filters).toEqual([]);
  });

  it('supports right-click on row label for Keep only and Exclude', () => {
    const store = renderWithStore(baseConfig);

    fireEvent.contextMenu(screen.getByText('East').closest('td')!);
    fireEvent.click(screen.getByRole('menuitem', { name: /Keep only “East”/ }));
    expect(store.getState().config.filters).toEqual([
      expect.objectContaining({ field: 'region', type: 'one_of', selectedValues: ['East'], isNot: false })
    ]);

    fireEvent.contextMenu(screen.getByText('West').closest('td')!);
    fireEvent.click(screen.getByRole('menuitem', { name: /Exclude “West”/ }));
    expect(store.getState().config.filters).toEqual([
      expect.objectContaining({ field: 'region', type: 'one_of', selectedValues: ['West'], isNot: true })
    ]);
  });

  it('supports double-click drilldown and rectangular range selection with live status bar', () => {
    const onDrilldown = vi.fn();
    renderWithStore(baseConfig, onDrilldown);

    const dataCells = Array.from(document.querySelectorAll('td.pivot-data-cell'));
    expect(dataCells.length).toBeGreaterThanOrEqual(2);

    // Double-click triggers instant drilldown
    fireEvent.doubleClick(dataCells[0]);
    expect(onDrilldown).toHaveBeenCalledTimes(1);

    // Click first cell + Shift+Click second cell selects both and shows summary bar
    fireEvent.mouseDown(dataCells[0], { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(dataCells[1], { button: 0, shiftKey: true });

    const statusBar = screen.getByRole('status', { name: 'Selection summary' });
    expect(statusBar).toHaveTextContent('Count: 2');
    expect(statusBar).toHaveTextContent('Sum: 340');
    expect(statusBar).toHaveTextContent('Avg: 170');
  });

  it('renders inline data bars on leaf cells when visual is set to bars', () => {
    const store = renderWithStore({
      rows: ['region'],
      columns: [],
      values: [{ field: 'sales', aggregation: 'sum', visual: 'bars' }],
      filters: []
    });
    expect(store.getState().config.values[0].visual).toBe('bars');

    const cells = Array.from(document.querySelectorAll('td.pivot-data-cell')) as HTMLElement[];
    // Leaf cells get linear-gradient data bars; Grand Total cell does not
    expect(cells[0].style.backgroundImage).toContain('linear-gradient');
    expect(cells[cells.length - 1].style.backgroundImage).toBe('');
  });
});

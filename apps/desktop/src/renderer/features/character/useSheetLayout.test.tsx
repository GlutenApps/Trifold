import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SubTab } from '../shell/SubTabs';
import {
  PIN_FROM,
  SheetTabPanel,
  scrollParent,
  useSheetLayout,
  useSheetTabs,
} from './useSheetLayout';

type Tab = 'actions' | 'spells' | 'notes';

/** Stands in for the browser's observer: `resize()` reports every watched element. */
function stubResizeObserver() {
  const watching: Array<{ report(): void }> = [];
  const disconnected = vi.fn();
  class Observer {
    private els: Element[] = [];
    constructor(private readonly cb: () => void) {
      watching.push({ report: () => this.els.length > 0 && this.cb() });
    }
    observe(el: Element) {
      this.els.push(el);
    }
    disconnect() {
      this.els = [];
      disconnected();
    }
  }
  vi.stubGlobal('ResizeObserver', Observer);
  return { resize: () => act(() => watching.forEach((w) => w.report())), disconnected };
}

function size(prop: 'clientWidth' | 'offsetHeight', of: (el: HTMLElement) => number) {
  return vi.spyOn(HTMLElement.prototype, prop, 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return of(this);
  });
}

function Shell({ bar = true, spells = true }: { bar?: boolean; spells?: boolean }) {
  const { rootRef, barRef, pinned, barHeight, style } = useSheetLayout(bar);
  const groups: SubTab<Tab>[] = [
    { id: 'actions', label: 'Actions' },
    ...(spells ? [{ id: 'spells' as const, label: 'Spells' }] : []),
    { id: 'notes', label: 'Notes' },
  ];
  const { shown, select, anchorRef } = useSheetTabs(groups, 'actions', barHeight);
  return (
    <div data-testid="scroller" style={{ overflowY: 'auto' }}>
      <div ref={rootRef} data-testid="root" className={pinned ? 'pinned' : ''} style={style}>
        {bar && <div ref={barRef} data-testid="bar" />}
        <span ref={anchorRef} data-testid="anchor" />
        {groups.map((g) => (
          <button key={g.id} type="button" onClick={() => select(g.id)}>
            {g.label}
          </button>
        ))}
        <p data-testid="shown">{shown}</p>
        <SheetTabPanel id="spells" shown={shown} groups={groups}>
          Spell list
        </SheetTabPanel>
      </div>
    </div>
  );
}

describe('the sheet’s layout shell', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('pins from 640 px of its own width, and follows the width as it changes', async () => {
    const { resize } = stubResizeObserver();
    let width = PIN_FROM - 1;
    size('clientWidth', () => width);
    render(<Shell />);
    expect(screen.getByTestId('root').className).toBe('');
    width = PIN_FROM;
    await resize();
    expect(screen.getByTestId('root').className).toBe('pinned');
  });

  it('gives the bar’s height to the root, and measures a bar that comes back', async () => {
    stubResizeObserver();
    let height = 44;
    size('offsetHeight', (el) => (el.dataset.testid === 'bar' ? height : 0));
    const { rerender } = render(<Shell />);
    expect(screen.getByTestId('root').style.getPropertyValue('--tb-h')).toBe('44px');
    rerender(<Shell bar={false} />);
    height = 60;
    rerender(<Shell />);
    expect(screen.getByTestId('root').style.getPropertyValue('--tb-h')).toBe('60px');
  });

  it('works unmeasured where there is no ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    render(<Shell />);
    expect(screen.getByTestId('root').className).toBe('');
    expect(screen.getByTestId('root').style.getPropertyValue('--tb-h')).toBe('0px');
  });

  it('shows the chosen tab while it is offered, and the first one when it is not', () => {
    const { rerender } = render(<Shell />);
    expect(screen.getByTestId('shown').textContent).toBe('actions');
    fireEvent.click(screen.getByRole('button', { name: 'Spells' }));
    expect(screen.getByTestId('shown').textContent).toBe('spells');
    rerender(<Shell spells={false} />);
    expect(screen.getByTestId('shown').textContent).toBe('actions');
    rerender(<Shell />);
    expect(screen.getByTestId('shown').textContent).toBe('spells');
  });

  it('names a panel after its tab and marks the one on show', () => {
    render(<Shell />);
    const panel = screen.getByRole('tabpanel', { name: 'Spells' });
    expect(panel.className).toBe('sh-grp sh-grp-spells');
    expect(panel.firstElementChild?.className).toBe('sh-grp-in');
    fireEvent.click(screen.getByRole('button', { name: 'Spells' }));
    expect(panel.className).toBe('sh-grp sh-grp-spells on');
  });

  it('names a panel that is not a tab now Abilities', () => {
    render(
      <SheetTabPanel id="abilities" shown="actions" groups={[{ id: 'actions', label: 'Actions' }]}>
        Scores
      </SheetTabPanel>,
    );
    expect(screen.getByRole('tabpanel', { name: 'Abilities' }).className).toBe(
      'sh-grp sh-grp-abilities',
    );
  });

  it('starts a new tab right under the bar when the tabs had scrolled past it', () => {
    stubResizeObserver();
    size('offsetHeight', (el) => (el.dataset.testid === 'bar' ? 40 : 0));
    let anchorTop = -100;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return { top: this.dataset.testid === 'anchor' ? anchorTop : 0 } as DOMRect;
    });
    render(<Shell />);
    const scroller = screen.getByTestId('scroller');
    expect(scrollParent(screen.getByTestId('anchor'))).toBe(scroller);
    scroller.scrollTop = 500;
    fireEvent.click(screen.getByRole('button', { name: 'Spells' }));
    expect(scroller.scrollTop).toBe(360);
    // Tabs still below the bar: the panel stays where it is.
    anchorTop = 80;
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(scroller.scrollTop).toBe(360);
  });
});

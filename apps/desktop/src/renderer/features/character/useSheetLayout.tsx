import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import type { SubTab } from '../shell/SubTabs';

/**
 * The layout shell the sheet and its editing state share (ADR 0080, ADR 0084): the width that
 * pins abilities on the left, the turn bar's height for the tabs that stick under it, the
 * sub-tabs with their scroll on a switch, and the tab panel's wrapper.
 */

/**
 * From this width abilities and skills are pinned on the left (UI guidelines §10). The same
 * number is written in the sheet's CSS (`@container sheet (min-width: 640px)` in character.css):
 * change the two together.
 */
export const PIN_FROM = 640;

/** The nearest ancestor that scrolls: the panel the sheet sits in. */
export function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

export interface SheetLayout {
  /** Goes on the sheet's root element, whose width is the one measured. */
  rootRef: RefObject<HTMLDivElement>;
  /** Goes on the turn bar. */
  barRef: RefObject<HTMLDivElement>;
  /** Wide enough for abilities and skills on the left. */
  pinned: boolean;
  barHeight: number;
  /** The root element's style: the bar's height, for the tabs that stick under it. */
  style: CSSProperties;
}

/**
 * Measures the sheet and its turn bar. `barKey` is for a bar that comes and goes: the bar is
 * measured again when it changes. Leave it out for a bar that is always there.
 */
export function useSheetLayout(barKey?: unknown): SheetLayout {
  const [width, setWidth] = useState(0);
  const [barHeight, setBarHeight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  // The sheet's own width decides whether abilities are pinned or a tab, as the CSS does. It is
  // measured before the first paint, so a wide panel never shows the narrow layout's tabs first.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // The tabs stick right under the turn bar, so they need its height.
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBarHeight(el.offsetHeight));
    ro.observe(el);
    setBarHeight(el.offsetHeight);
    return () => ro.disconnect();
  }, [barKey]);

  return {
    rootRef,
    barRef,
    pinned: width >= PIN_FROM,
    barHeight,
    style: { '--tb-h': `${barHeight}px` } as CSSProperties,
  };
}

export interface SheetTabs<G extends string> {
  /** The tab on show: the one chosen while it is offered, otherwise `fallback`. */
  shown: G;
  select(g: G): void;
  /** Goes on the empty element just above the tabs. */
  anchorRef: RefObject<HTMLSpanElement>;
}

/**
 * The sheet's sub-tabs: which one is chosen, and where the panel scrolls to on a switch. `groups`
 * are the tabs offered now; a chosen tab that is no longer offered shows `fallback` instead.
 */
export function useSheetTabs<G extends string>(
  groups: SubTab<G>[],
  fallback: G,
  barHeight: number,
): SheetTabs<G> {
  const [group, setGroup] = useState<G>(fallback);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const switched = useRef(false);
  const shown: G = groups.some((g) => g.id === group) ? group : fallback;

  const select = (g: G) => {
    switched.current = true;
    setGroup(g);
  };
  // Switching while the tabs are stuck starts the new tab right under them; otherwise the
  // panel stays where it is.
  useLayoutEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    const anchor = anchorRef.current;
    const scroller = scrollParent(anchor);
    if (!anchor || !scroller) return;
    const top = anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (top < barHeight) scroller.scrollTop += top - barHeight;
  }, [shown, barHeight]);

  return { shown, select, anchorRef };
}

/** One sub-tab's panel. Every panel stays in the page; the one on show carries `on`. */
export function SheetTabPanel<G extends string>({
  id,
  shown,
  groups,
  children,
}: {
  id: G;
  shown: G;
  groups: SubTab<G>[];
  children: ReactNode;
}) {
  return (
    <div
      className={`sh-grp sh-grp-${id}${shown === id ? ' on' : ''}`}
      role="tabpanel"
      aria-label={groups.find((g) => g.id === id)?.label ?? 'Abilities'}
    >
      <div className="sh-grp-in">{children}</div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { FADE_MS, useRollFloatStore, type RollFloat } from '../../stores/rollFloatStore';
import { useShellStore } from '../../stores/shellStore';

/** How often a float's time is counted down. */
const TICK_MS = 100;

/**
 * Table rolls rising from the strip's Dice button (ADR 0099): one float per roller, stacked
 * above the button, newest roller at the bottom. Each stays `FLOAT_MS`, then fades; the pointer
 * on one holds it, and on the GM's console the time runs only while Trifold is the window in
 * front. A click opens the Dice pop-up on its Table tab with that roll picked out; opening the
 * pop-up any way clears them, since its Table tab has them all.
 *
 * The floats are for the eye and the mouse: they take no focus, and each roll is said once
 * through a polite live region instead. Ctrl+D opens the same rolls from the keyboard.
 */
export function RollFloats() {
  const floats = useRollFloatStore((s) => s.floats);
  const showInLog = useRollFloatStore((s) => s.showInLog);
  const pop = useShellStore((s) => s.pop);
  const gm = useShellStore((s) => s.role !== 'player');
  const [held, setHeld] = useState<ReadonlySet<string>>(() => new Set());
  const heldRef = useRef(held);
  heldRef.current = held;
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const [said, setSaid] = useState({ text: '', n: 0 });
  const announced = useRef(new Set<string>());
  const any = floats.length > 0;

  // The Dice pop-up opened: what floated is in its Table tab now.
  useEffect(() => {
    if (pop === 'dice') useRollFloatStore.getState().clear();
  }, [pop]);

  useEffect(() => {
    if (!any) return;
    let last = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const passed = now - last;
      last = now;
      // The GM may be looking at something else on this computer: their rolls wait for them.
      if (gm && !document.hasFocus()) return;
      useRollFloatStore.getState().tick(passed, heldRef.current);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [any, gm]);

  // Above the Dice button, right-aligned to it, like the pop-up it opens.
  useLayoutEffect(() => {
    if (!any) return;
    const measure = () => {
      const rect = document.querySelector('[data-pop="dice"]')?.getBoundingClientRect();
      setPlace(
        rect && rect.width > 0
          ? {
              right: Math.max(12, window.innerWidth - rect.right),
              bottom: window.innerHeight - rect.top + 6,
            }
          : null,
      );
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [any]);

  // Each roll is said once, as it arrives; a roller gone lets go of the pointer's hold.
  useEffect(() => {
    const fresh = floats.filter((f) => !announced.current.has(f.entryId));
    for (const f of fresh) announced.current.add(f.entryId);
    // A new node each time, so a roll that reads the same as the last is said again.
    if (fresh.length) setSaid((was) => ({ text: fresh.map(spoken).join('. '), n: was.n + 1 }));
    if (!any) announced.current.clear();
    const rollers = new Set(floats.map((f) => f.key));
    if ([...heldRef.current].some((by) => !rollers.has(by))) {
      setHeld(new Set([...heldRef.current].filter((by) => rollers.has(by))));
    }
  }, [floats, any]);

  const hold = (by: string, on: boolean) =>
    setHeld((h) => {
      const next = new Set(h);
      if (on) next.add(by);
      else next.delete(by);
      return next;
    });

  return (
    <>
      <div className="sr-only" aria-live="polite" data-testid="roll-float-said">
        {said.text && <span key={said.n}>{said.text}</span>}
      </div>
      {any && place && (
        <div className="roll-floats" style={place} aria-hidden="true" data-testid="roll-floats">
          {floats.map((f) => (
            <div
              key={f.key}
              className={`roll-float${f.left <= FADE_MS && !held.has(f.key) ? ' fading' : ''}${f.outcome ? ` ${f.outcome}` : ''}`}
              data-testid="roll-float"
              style={{ transitionDuration: `${FADE_MS}ms` }}
              title="Show in the roll log"
              onMouseEnter={() => hold(f.key, true)}
              onMouseLeave={() => hold(f.key, false)}
              onClick={() => showInLog(f.entryId)}
            >
              {/* A new roll from the same roller rises again in the same place. */}
              <span key={f.n} className="roll-float-body">
                <span className="roll-float-total">{f.total}</span>
                <span className="roll-float-text">
                  <strong>{f.by}</strong>
                  <span className="muted">{f.label}</span>
                </span>
                {f.more > 0 && (
                  <span className="badge roll-float-more" title="Earlier rolls it covered">
                    +{f.more}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function spoken(f: RollFloat): string {
  const flourish =
    f.outcome === 'crit' ? ', natural 20' : f.outcome === 'fumble' ? ', natural 1' : '';
  return `${f.by} rolled ${f.total}${flourish}: ${f.label}`;
}

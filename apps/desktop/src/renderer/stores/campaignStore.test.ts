import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import { useCampaignStore } from './campaignStore';

const store = () => useCampaignStore.getState();

beforeEach(() => {
  useCampaignStore.setState({ error: null });
});

describe('campaignStore errors', () => {
  it('keeps a failed save on screen through a reload: only Dismiss takes it down', async () => {
    vi.mocked(window.trifold.encounters.save).mockRejectedValueOnce(new Error('disk full'));
    expect(await store().saveEncounter({ id: 'e1' } as never)).toBeNull();
    expect(store().error).toBe('disk full');
    // Panels load the campaign when they open; that used to wipe the message.
    await store().load();
    expect(store().error).toBe('disk full');
    store().clearError();
    expect(store().error).toBeNull();
  });

  it('shows what main has open after a failed import, and its message', async () => {
    const open = {
      campaign: { id: 'c1', slug: 'c1', name: 'Before' },
    } as unknown as CampaignBundle;
    useCampaignStore.setState({ current: open });
    vi.mocked(window.trifold.campaigns.importXml).mockRejectedValueOnce(new Error('disk full'));
    // Main could not put back the campaign open before.
    vi.mocked(window.trifold.campaigns.current).mockResolvedValueOnce(null);
    await store().importXml('new', undefined, 'C:/files/one-shot.xml');
    expect(store().error).toBe('disk full');
    expect(store().current).toBeNull();
    expect(store().importing).toBe(false);
  });

  it('takes a failed load’s message down when the next load works', async () => {
    vi.mocked(window.trifold.campaigns.list).mockRejectedValueOnce(new Error('no Library'));
    await store().load();
    expect(store().error).toBe('no Library');
    await store().load();
    expect(store().error).toBeNull();
    expect(store().loading).toBe(false);
  });
});

/**
 * An answer from main that arrives after another campaign was opened is not put into that
 * campaign's bundle. The second campaign holds the same ids, as a duplicate of the first would.
 */
describe('campaignStore after a campaign switch', () => {
  const bundle = (id: string) =>
    ({
      campaign: { id, slug: id, name: id },
      pcs: [{ id: 'p1', name: 'Thora' }],
      npcs: [{ id: 'n1', name: 'Mira' }],
      scenes: [{ id: 's1', name: 'Gate', parentId: null }],
      notes: [{ id: 't1', title: 'Rumours', parentId: null, order: 0 }],
      sessions: [{ id: 'x1', startedAt: '2026-12-01T00:00:00.000Z' }],
      encounters: [{ id: 'e1', name: 'Ambush', updatedAt: '2026-12-01T00:00:00.000Z' }],
    }) as unknown as CampaignBundle;

  type Fn = (...args: never[]) => unknown;
  const api = () => window.trifold;
  const cases: Array<[name: string, ipc: () => Fn, answer: unknown, act: () => Promise<unknown>]> =
    [
      [
        'saveSession',
        () => api().sessions.save,
        { id: 'x2', startedAt: '2026-12-02T00:00:00.000Z' },
        () => store().saveSession({ id: 'x2' } as never),
      ],
      ['removeSession', () => api().sessions.remove, undefined, () => store().removeSession('x1')],
      [
        'saveScene (new)',
        () => api().scenes.save,
        { id: 's2', name: 'Keep' },
        () => store().saveScene({ id: '', name: 'Keep' } as never),
      ],
      [
        'saveScene (held, failing)',
        () => api().scenes.save,
        new Error('disk full'),
        () => store().saveScene({ id: 's1', name: 'Gate, night' } as never),
      ],
      ['removeScene', () => api().scenes.remove, undefined, () => store().removeScene('s1')],
      [
        'saveNote',
        () => api().notes.save,
        { id: 't2', title: 'Leads' },
        () => store().saveNote({ id: 't2', title: 'Leads' } as never),
      ],
      [
        'captureNote',
        () => api().notes.capture,
        { folder: { id: 'f1', title: 'Inbox' }, note: { id: 't3', title: 'Jot' } },
        () => store().captureNote('Jot', ''),
      ],
      ['removeNote', () => api().notes.remove, undefined, () => store().removeNote('t1')],
      [
        'saveNpc (new)',
        () => api().npcs.save,
        { id: 'n2', name: 'Oswin' },
        () => store().saveNpc({ id: '', name: 'Oswin' } as never),
      ],
      [
        'saveNpc (held, failing)',
        () => api().npcs.save,
        new Error('disk full'),
        () => store().saveNpc({ id: 'n1', name: 'Mira the elder' } as never),
      ],
      [
        'copyNpc',
        () => api().npcs.copyFrom,
        { id: 'n3', name: 'Copy' },
        () => store().copyNpc('other', 'n9'),
      ],
      [
        'npcFromRecord',
        () => api().npcs.fromRecord,
        { id: 'n4', name: 'Goblin' },
        () => store().npcFromRecord('r1'),
      ],
      ['removeNpc', () => api().npcs.remove, undefined, () => store().removeNpc('n1')],
      [
        'update',
        () => api().campaigns.update,
        { id: 'c1', slug: 'c1', name: 'Renamed' },
        () => store().update({ name: 'Renamed' }),
      ],
      [
        'savePc (new)',
        () => api().pcs.save,
        { id: 'p2', name: 'Bren' },
        () => store().savePc({ id: '', name: 'Bren' } as never),
      ],
      [
        'savePc (held, failing)',
        () => api().pcs.save,
        new Error('disk full'),
        () => store().savePc({ id: 'p1', name: 'Thora II' } as never),
      ],
      [
        'copyPc',
        () => api().pcs.copyFrom,
        { id: 'p3', name: 'Copy' },
        () => store().copyPc('other', 'p9'),
      ],
      ['removePc', () => api().pcs.remove, undefined, () => store().removePc('p1')],
      [
        'saveEncounter',
        () => api().encounters.save,
        { id: 'e2', name: 'Bridge', updatedAt: '2026-12-02T00:00:00.000Z' },
        () => store().saveEncounter({ id: 'e2' } as never),
      ],
      [
        'removeEncounter',
        () => api().encounters.remove,
        undefined,
        () => store().removeEncounter('e1'),
      ],
    ];

  it.each(cases)(
    '%s still calls main and leaves the other bundle alone',
    async (_n, ipc, answer, act) => {
      let settle = (): void => undefined;
      const mock = vi.mocked(ipc() as (...args: unknown[]) => Promise<unknown>);
      mock.mockReset();
      mock.mockImplementationOnce(
        () =>
          new Promise((done, refuse) => {
            settle = () => (answer instanceof Error ? refuse(answer) : done(answer));
          }),
      );
      useCampaignStore.setState({ current: bundle('c1') });
      const acting = act();
      // Actions that let a card's earlier writes settle first reach main a moment later.
      await vi.waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
      const other = bundle('c2');
      useCampaignStore.setState({ current: other });
      settle();
      await acting;
      expect(store().current).toBe(other);
    },
  );

  it('still merges the answer when the same campaign is open', async () => {
    vi.mocked(window.trifold.notes.save).mockResolvedValueOnce({
      id: 't2',
      title: 'Leads',
    } as never);
    useCampaignStore.setState({ current: bundle('c1') });
    await store().saveNote({ id: 't2', title: 'Leads' } as never);
    expect(store().current!.notes.map((n) => n.id)).toEqual(['t1', 't2']);
  });
});

describe('campaignStore: one create or duplicate at a time (renderer-shell#11)', () => {
  it('makes one campaign when Create is pressed twice before the first is made', async () => {
    let made!: () => void;
    vi.mocked(window.trifold.campaigns.create).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          made = () => resolve({ campaign: { id: 'c9', name: 'Twice' } } as CampaignBundle);
        }),
    );
    const first = useCampaignStore.getState().create('Twice');
    const second = useCampaignStore.getState().create('Twice');
    await vi.waitFor(() => expect(window.trifold.campaigns.create).toHaveBeenCalledTimes(1));
    made();
    await Promise.all([first, second]);
    expect(window.trifold.campaigns.create).toHaveBeenCalledTimes(1);
  });

  it('duplicates once when Duplicate is clicked twice, and again once the first is done', async () => {
    vi.mocked(window.trifold.campaigns.duplicate).mockResolvedValue({ id: 'copy' } as never);
    await Promise.all([
      useCampaignStore.getState().duplicate('c1'),
      useCampaignStore.getState().duplicate('c1'),
    ]);
    expect(window.trifold.campaigns.duplicate).toHaveBeenCalledTimes(1);
    await useCampaignStore.getState().duplicate('c1');
    expect(window.trifold.campaigns.duplicate).toHaveBeenCalledTimes(2);
  });
});

import { describe, expect, it } from 'vitest';
import {
  ancestorsOf,
  canPlaceUnder,
  descendantsOf,
  dropTarget,
  flattenTree,
  liftChildren,
  placeItem,
  type TreeItem,
} from './tree';

interface Item extends TreeItem {
  folder: boolean;
}

const item = (id: string, order: number, parentId: string | null = null, folder = false): Item => ({
  id,
  parentId,
  order,
  folder,
  createdAt: `2026-11-01T00:00:0${order}.000Z`,
});
const isFolder = (i: Item) => i.folder;

const items = [
  item('intro', 0),
  item('act1', 1, null, true),
  item('gate', 0, 'act1'),
  item('hall', 1, 'act1'),
  item('later', 2, 'act1', true),
  item('rumours', 0, 'later'),
  item('end', 2),
];

const place = (changed: Item[]) => changed.map((c) => `${c.id}@${c.parentId ?? 'root'}:${c.order}`);

describe('tree rows', () => {
  it('hides a collapsed folder’s rows', () => {
    expect(flattenTree(items, isFolder, new Set(['act1'])).map((r) => r.item.id)).toEqual([
      'intro',
      'act1',
      'end',
    ]);
  });

  it('lists descendants depth-first and ancestors root-first', () => {
    expect(descendantsOf(items, 'act1').map((i) => i.id)).toEqual([
      'gate',
      'hall',
      'later',
      'rumours',
    ]);
    expect(ancestorsOf(items, items[5]!).map((i) => i.id)).toEqual(['act1', 'later']);
  });

  it('shows items a damaged file left out of the walk at the root, with what is under them', () => {
    const damaged = [
      ...items,
      // Two folders that name each other as parent, and a note in one of them.
      item('loopA', 3, 'loopB', true),
      item('loopB', 4, 'loopA', true),
      item('inLoop', 0, 'loopA'),
      // A folder whose parent is gone, with a note in it.
      item('lost', 5, 'gone', true),
      item('inLost', 0, 'lost'),
    ];
    const rows = flattenTree(damaged, isFolder).map((r) => `${r.item.id}:${r.depth}`);
    expect(rows).toEqual([
      'intro:0',
      'act1:0',
      'gate:1',
      'hall:1',
      'later:1',
      'rumours:2',
      'end:0',
      'loopB:0',
      'loopA:1',
      'inLoop:2',
      'lost:0',
      'inLost:1',
    ]);
    // Every item is on one row once.
    expect(new Set(rows).size).toBe(damaged.length);
    expect(descendantsOf(damaged, 'loopA').map((i) => i.id)).toEqual(['inLoop', 'loopB']);
  });

  it('never lets a folder go inside itself or its contents', () => {
    expect(canPlaceUnder(items, 'act1', 'act1')).toBe(false);
    expect(canPlaceUnder(items, 'act1', 'later')).toBe(false);
    expect(canPlaceUnder(items, 'act1', null)).toBe(true);
    expect(canPlaceUnder(items, 'gate', 'later')).toBe(true);
  });
});

describe('dropTarget', () => {
  it('lands before or after the row, in that row’s folder', () => {
    expect(dropTarget(items, isFolder, 'end', 'gate', 'before')).toEqual({
      parentId: 'act1',
      index: 0,
    });
    expect(dropTarget(items, isFolder, 'end', 'gate', 'after')).toEqual({
      parentId: 'act1',
      index: 1,
    });
  });

  it('skips the dragged row when counting siblings', () => {
    // Dragging gate below hall: hall is index 0 once gate is out of the way.
    expect(dropTarget(items, isFolder, 'gate', 'hall', 'after')).toEqual({
      parentId: 'act1',
      index: 1,
    });
  });

  it('puts an inside drop last in the folder, and refuses it on a note', () => {
    expect(dropTarget(items, isFolder, 'end', 'act1', 'inside')).toEqual({
      parentId: 'act1',
      index: 3,
    });
    expect(dropTarget(items, isFolder, 'end', 'gate', 'inside')).toBeNull();
  });

  it('refuses a drop onto itself or into its own contents', () => {
    expect(dropTarget(items, isFolder, 'gate', 'gate', 'before')).toBeNull();
    expect(dropTarget(items, isFolder, 'act1', 'later', 'inside')).toBeNull();
    expect(dropTarget(items, isFolder, 'act1', 'rumours', 'after')).toBeNull();
    expect(dropTarget(items, isFolder, 'act1', 'missing', 'after')).toBeNull();
  });
});

describe('placeItem', () => {
  it('renumbers the destination folder and reports only what changed', () => {
    expect(place(placeItem(items, 'end', 'act1', 0))).toEqual([
      'end@act1:0',
      'gate@act1:1',
      'hall@act1:2',
      'later@act1:3',
    ]);
  });

  it('moves within a folder without touching other folders', () => {
    expect(place(placeItem(items, 'hall', 'act1', 0))).toEqual(['hall@act1:0', 'gate@act1:1']);
  });

  it('clamps the index and returns nothing for a no-op or a forbidden move', () => {
    expect(place(placeItem(items, 'intro', null, 99))).toEqual([
      'act1@root:0',
      'end@root:1',
      'intro@root:2',
    ]);
    expect(placeItem(items, 'gate', 'act1', 0)).toEqual([]);
    expect(placeItem(items, 'act1', 'later', 0)).toEqual([]);
    expect(placeItem(items, 'missing', null, 0)).toEqual([]);
  });
});

describe('liftChildren', () => {
  it('moves a folder’s children under its parent, after what is there', () => {
    expect(place(liftChildren(items, 'act1'))).toEqual([
      'gate@root:3',
      'hall@root:4',
      'later@root:5',
    ]);
    expect(place(liftChildren(items, 'later'))).toEqual(['rumours@act1:3']);
  });

  it('gives nothing for an empty folder, a plain item or an unknown id', () => {
    expect(liftChildren(items, 'intro')).toEqual([]);
    expect(liftChildren(items, 'missing')).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { editedOnto } from './editedOnto';

interface Card {
  id: string;
  name: string;
  maxHp: number;
  currentHp?: number;
  conditions: string[];
  passives: { perception: number; insight: number };
  notes?: string;
}

const opened: Card = {
  id: 'p1',
  name: 'Thora',
  maxHp: 30,
  currentHp: 30,
  conditions: [],
  passives: { perception: 12, insight: 10 },
  notes: 'Owes the innkeeper.',
};

describe('editedOnto', () => {
  it('keeps what changed on the card while the form was open', () => {
    // A fight ended and a phone added a condition; the form only renamed the PC.
    const latest: Card = { ...opened, currentHp: 11, conditions: ['Poisoned'] };
    const saved = editedOnto(opened, { ...opened, name: 'Thora Ironhand' }, latest);
    expect(saved).toEqual({ ...latest, name: 'Thora Ironhand' });
  });

  it('writes a field the form changed over the card’s, nested ones whole', () => {
    const latest: Card = { ...opened, currentHp: 11 };
    const edited: Card = {
      ...opened,
      currentHp: 25,
      passives: { ...opened.passives, perception: 14 },
    };
    expect(editedOnto(opened, edited, latest)).toEqual({
      ...latest,
      currentHp: 25,
      passives: { perception: 14, insight: 10 },
    });
  });

  it('takes a field off when the form cleared it, and leaves one the card lost alone', () => {
    const { notes: _cleared, ...withoutNotes } = opened;
    expect(editedOnto(opened, withoutNotes, { ...opened, currentHp: 5 })).toEqual({
      ...withoutNotes,
      currentHp: 5,
    });
    const { currentHp: _gone, ...latest } = opened;
    expect(editedOnto(opened, { ...opened, name: 'T' }, latest)).toEqual({ ...latest, name: 'T' });
  });

  it('saves the form’s card as it is when the card is new or gone', () => {
    const edited = { ...opened, name: 'New' };
    expect(editedOnto(opened, edited, undefined)).toBe(edited);
  });
});

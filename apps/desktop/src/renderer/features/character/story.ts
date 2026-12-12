import { SHEET_STORY_KEYS, type Sheet, type SheetStory } from '@trifold/schema';

/** What the sheet calls each part of the character's story (docs/CHARACTER-SHEET.md, item 25). */
export const STORY_LABELS: Readonly<Record<keyof SheetStory, string>> = {
  personality: 'Personality traits',
  ideals: 'Ideals',
  bonds: 'Bonds',
  flaws: 'Flaws',
  appearance: 'Appearance',
  backstory: 'Backstory',
  allies: 'Allies and organizations',
};

/** The story's parts that say something, in the sheet's order. */
export function storyShown(sheet: Pick<Sheet, 'story'> | undefined) {
  return SHEET_STORY_KEYS.flatMap((key) => {
    const text = sheet?.story?.[key]?.trim();
    return text ? [{ key, label: STORY_LABELS[key], text }] : [];
  });
}

import { libraryUrl } from '@trifold/api';
import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { CardPicture } from '../library/LibraryCard';

/**
 * A character's picture, the same one on its card (Library › Characters) and in its sheet's
 * header: pressing it adds or changes the picture, and the × in its corner takes it off.
 */
export function CharacterPicture({
  character,
  size = 'card',
}: {
  character: Character;
  size?: 'card' | 'head';
}) {
  const setPortrait = useCharacterStore((s) => s.setPortrait);
  return (
    <CardPicture
      name={character.name}
      src={character.portrait ? libraryUrl(character.portrait) : null}
      glyph="person"
      size={size}
      onChoose={() => void setPortrait(character.id)}
      onRemove={() => void setPortrait(character.id, true)}
    />
  );
}

import { useCharacterStore } from '../../stores/characterStore';

/**
 * A character that could not be saved, made or imported, said wherever a character is open:
 * the list, the editor, the builders and the player console's Sheets tab.
 */
export function CharacterSaveError() {
  const error = useCharacterStore((s) => s.error);
  const clearError = useCharacterStore((s) => s.clearError);
  if (!error) return null;
  return (
    <div className="banner error" role="alert" data-testid="character-save-error">
      <span>{error}</span>
      <button type="button" className="btn small" onClick={clearError}>
        Dismiss
      </button>
    </div>
  );
}

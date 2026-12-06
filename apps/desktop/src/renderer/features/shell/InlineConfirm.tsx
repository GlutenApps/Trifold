/**
 * The inline confirm (UI guidelines §9): a row's actions become one line, a muted question,
 * then the action and Keep. Keep or Escape cancels; Keep takes focus, so Enter never confirms
 * by accident. No dialogs. `verb` names the action ("Delete", "Remove", "Restore"); `question`
 * replaces the visible "Verb name?" when the consequence needs saying. An action that is not a
 * delete gives its own words: `action` for its button where the verb alone is not enough, `tone`
 * for a button that is not the danger one, and `keep` for the cancel's.
 */
export function InlineConfirm({
  name,
  verb = 'Delete',
  question,
  action = verb,
  tone = 'danger',
  keep = 'Keep',
  onConfirm,
  onKeep,
}: {
  name: string;
  verb?: string;
  question?: string;
  action?: string;
  tone?: 'danger' | 'primary';
  keep?: string;
  onConfirm(): void;
  onKeep(): void;
}) {
  return (
    <span
      className="inline-confirm"
      role="group"
      aria-label={`${verb} ${name}?`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onKeep();
        }
      }}
    >
      <span className="muted small inline-confirm-text">{question ?? `${verb} ${name}?`}</span>
      <button type="button" className={`btn small ${tone}`} onClick={onConfirm}>
        {action}
      </button>
      <button type="button" className="btn small" autoFocus onClick={onKeep}>
        {keep}
      </button>
    </span>
  );
}

import { useState, type ReactNode } from 'react';

/**
 * The stronger confirm for a delete a click is not enough for (UI guidelines §9): a line saying
 * what goes, a field that must read DELETE, the danger button, disabled until it does, and Keep.
 * Enter in the field deletes once the word is typed; Escape or Keep cancels. `children` is the
 * warning line, `name` what the field's label calls the thing, `action` the button's words.
 */
export function TypedDeleteConfirm({
  name,
  action,
  className,
  testId,
  onDelete,
  onCancel,
  children,
}: {
  name: string;
  action: string;
  /** A class beside the form's own, for a caller that lays it out differently. */
  className?: string;
  testId?: string;
  onDelete(): void;
  onCancel(): void;
  children: ReactNode;
}) {
  const [typed, setTyped] = useState('');
  const ready = typed === 'DELETE';
  return (
    <form
      className={`campaign-delete${className ? ` ${className}` : ''}`}
      data-testid={testId}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onDelete();
      }}
    >
      <p className="small">{children}</p>
      <div className="row">
        <input
          type="text"
          aria-label={`Type DELETE to delete ${name}`}
          placeholder="DELETE"
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onCancel();
            }
          }}
        />
        <button type="submit" className="btn danger" disabled={!ready}>
          {action}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Keep
        </button>
      </div>
    </form>
  );
}

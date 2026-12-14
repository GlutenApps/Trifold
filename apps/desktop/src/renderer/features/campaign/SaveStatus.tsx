/**
 * An autosaved editor's state beside its title: Saved, Unsaved while a change waits, or Not
 * saved when the last write failed. The banner of the panel that asked says why; this says
 * that the text on screen is not on disk yet.
 */
export function SaveStatus({ dirty, failed }: { dirty: boolean; failed: boolean }) {
  if (dirty && failed) {
    return (
      <span
        className="small note-status warn-text"
        aria-live="polite"
        title="The last save failed. It is tried again with your next change, or when you leave."
      >
        Not saved
      </span>
    );
  }
  return (
    <span className="muted small note-status" aria-live="polite">
      {dirty ? 'Unsaved' : 'Saved'}
    </span>
  );
}

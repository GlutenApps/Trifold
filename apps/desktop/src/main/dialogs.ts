import type { OpenDialogReturnValue } from 'electron';

/** The one file or folder an open dialog gave, or null when it was cancelled. */
export function pickedPath(result: OpenDialogReturnValue): string | null {
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

/** `name` without the characters a file name cannot hold on Windows. */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '');
}

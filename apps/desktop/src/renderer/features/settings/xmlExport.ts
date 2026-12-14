import { useState } from 'react';
import type { XmlExportPreview, XmlExportResult } from '@trifold/api';
import { joinNames, kindCount, plural } from '../../format';
import { done, failed, type Result } from '../shell/ResultMessage';

/**
 * Export as compendium XML (DATA-FORMATS.md §2.15, ADR 0098), shared by the Homebrew row on
 * Sources › Files and a campaign's Export panel (its own creatures): the preview, the warning
 * before writing user content (DESIGN.md §8), the save dialog in main, and the line saying what
 * was written.
 */

/** "14 monsters and 3 spells", or "no records". */
function kindsLine(counts: Partial<Record<string, number>>): string {
  const parts = Object.entries(counts)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => kindCount(k, n ?? 0));
  return parts.length ? joinNames(parts) : 'no records';
}

/** What an export wrote, for the line under its row. */
export function exportedLine(result: XmlExportResult, preview: XmlExportPreview): string {
  const left = Object.values(preview.leftOut).reduce((sum, n) => sum + (n ?? 0), 0);
  return [
    `Exported ${kindsLine(result.written)} to ${result.path}.`,
    left > 0 &&
      `${kindsLine(preview.leftOut)} left out: the XML format has no place for ${left === 1 ? 'it' : 'them'}.`,
    result.renamed > 0 &&
      `${plural(result.renamed, 'record')} shared a name with another and ${result.renamed === 1 ? 'was' : 'were'} numbered.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The warning before exporting copies of imported content (DESIGN.md §8). */
export function userContentLine(preview: XmlExportPreview): string {
  const { records, sources } = preview.userContent;
  const from = sources.length ? ` from ${joinNames(sources)}` : ' from files you imported';
  return `${plural(records, 'record')} ${records === 1 ? 'is a copy' : 'are copies'} of content${from}, not the SRD. Share the file only where its licence allows.`;
}

export interface XmlExport {
  /** The preview while its user-content warning waits for Export… or Cancel. */
  warning: XmlExportPreview | null;
  /** What the last export wrote, or why it failed. */
  message: Result | null;
  busy: boolean;
  start(): Promise<void>;
  confirm(): Promise<void>;
  cancel(): void;
  dismiss(): void;
}

/** `name` is what the save dialog suggests, without `.xml`. */
export function useXmlExport(sourceId: string, name?: string): XmlExport {
  const [warning, setWarning] = useState<XmlExportPreview | null>(null);
  const [message, setMessage] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const write = async (preview: XmlExportPreview) => {
    setWarning(null);
    setBusy(true);
    try {
      const result = await window.trifold.sources.exportXml(sourceId, name);
      if (result) setMessage(done(exportedLine(result, preview)));
    } catch (err) {
      setMessage(failed(err, 'Export failed: '));
    } finally {
      setBusy(false);
    }
  };
  return {
    warning,
    message,
    busy,
    async start() {
      setMessage(null);
      try {
        const preview = await window.trifold.sources.exportPreview(sourceId);
        if (preview.userContent.records > 0) setWarning(preview);
        else await write(preview);
      } catch (err) {
        setMessage(failed(err, 'Export failed: '));
      }
    },
    async confirm() {
      if (warning) await write(warning);
    },
    cancel() {
      setWarning(null);
    },
    dismiss() {
      setMessage(null);
    },
  };
}

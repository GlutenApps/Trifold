import { z } from 'zod';
import { Edition } from './common';

/**
 * One compendium entry (DESIGN.md §5.1): the header every kind shares. The kind-specific `data`
 * shapes and the `CompendiumRecord` union live in `compendium.ts`.
 */
export const RECORD_SCHEMA_VERSION = 1;

export const RecordRef = z.object({
  recordId: z.string().min(1),
  sourceId: z.string().min(1),
  key: z.string(),
  edition: Edition,
});
export type RecordRef = z.infer<typeof RecordRef>;

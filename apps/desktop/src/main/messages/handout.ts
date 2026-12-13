import {
  HANDOUT_PICTURES_MAX,
  HANDOUT_TEXT_MAX,
  HANDOUT_TITLE_MAX,
  type MessageHandout,
  type Note,
} from '@trifold/schema';
import { handoutPictureRef, markdownPictures } from '@trifold/rules';
import { TalkError } from './conversations';

/** A note's own picture, as its markdown names it: a file in the campaign's `images/`. */
const NOTE_PICTURE = /^images\/[0-9A-Za-z_-]+\.(?:png|jpe?g|webp)$/;

/** A picture copied for a message: its path in the campaign, and its size. */
export interface CopiedPicture {
  path: string;
  width?: number;
  height?: number;
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * One of the GM's notes as a handout (ADR 0103): a copy made now, so what a player was shown
 * stays what they were shown. Each of the note's own pictures is copied beside the messages'
 * pictures (`copy`), and the text names it by its place in the handout (`picture:n`). A picture
 * that cannot be copied, or one past `HANDOUT_PICTURES_MAX`, stays named as it was, and shows as
 * its words. Refused for a folder, or a note too long to send.
 */
export async function makeHandout(
  note: Pick<Note, 'kind' | 'title' | 'body'>,
  copy: (src: string) => Promise<CopiedPicture | null>,
): Promise<{ handout: MessageHandout; copied: string[] }> {
  if (note.kind !== 'note') throw new TalkError('Only a note can be sent as a handout.');
  if (note.body.length > HANDOUT_TEXT_MAX) {
    throw new TalkError('That note is too long to send as a handout.');
  }
  let body = note.body;
  const pictures: MessageHandout['pictures'] = [];
  const copied: string[] = [];
  for (const src of markdownPictures(note.body)) {
    if (pictures.length >= HANDOUT_PICTURES_MAX || !NOTE_PICTURE.test(src)) continue;
    const picture = await copy(src).catch(() => null);
    if (!picture) continue;
    copied.push(picture.path);
    const ref = handoutPictureRef(pictures.length);
    pictures.push({
      path: picture.path,
      ...(picture.width ? { width: picture.width } : {}),
      ...(picture.height ? { height: picture.height } : {}),
    });
    body = body.replace(new RegExp(`\\]\\(\\s*<?${escaped(src)}>?`, 'g'), `](${ref}`);
  }
  const title = note.title.trim().slice(0, HANDOUT_TITLE_MAX) || 'Untitled note';
  return { handout: { kind: 'handout', title, body, pictures }, copied };
}

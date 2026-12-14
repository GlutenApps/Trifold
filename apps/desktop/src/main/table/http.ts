import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { TABLE_PICTURE_ROUTES, visibleTokenIds, type Claim } from '@trifold/rules';
import type { TableSnapshot } from '@trifold/api';
import type { IconResources } from '../icons';
import type { LibrarySession } from '../library/session';
import { errorMessage, type Logger } from '../log';
import { resolveMediaIcon, resolveMediaPath } from '../media';
import { requestPath } from './requestPath';
import type { SharedContent } from './sharedContent';

/**
 * What the table server answers over HTTP (ADR 0043, docs/PLAYER-CONNECTOR.md): the player page,
 * the map picture, token and portrait pictures of what is on the table, and the shared records
 * for a device that proves its token. It reads the hub through `TableHttpHost` and changes
 * nothing.
 */

/** What the HTTP side reads of the table, as it is at the moment of the request. */
export interface TableHttpHost {
  /** The private-address and Host checks every request passes. */
  allowed(req: IncomingMessage): boolean;
  snapshot(): TableSnapshot | null;
  mapImage(): { sceneId: string; imageKey: string; jpeg: Buffer } | null;
  shared(): SharedContent;
  /** Whether a device token is one the table knows. */
  knownToken(token: string): boolean;
  claims(): Claim[];
  /** The device of each connected page; null for a page that holds nothing yet. */
  viewers(): Array<string | null>;
  /** A message's picture, as a media address, while a device holding a member is connected (ADR 0103). */
  messagePicture(
    conversationId: string,
    messageId: string,
    index: number,
  ): Promise<string | undefined>;
  icons: IconResources;
  session: LibrarySession;
  /** The built player client (`out/web`). */
  webDir: string;
  logger: Logger;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

const IMAGE_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif']);

/** Answers one request. Never throws: a failure is logged and answered with 500. */
export async function serveTable(
  host: TableHttpHost,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (!host.allowed(req)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const path = requestPath(req.url);
  if (path === null) {
    res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Bad request');
    return;
  }
  const common = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  try {
    const map = TABLE_PICTURE_ROUTES.map.exec(path);
    if (map) {
      const img = host.mapImage();
      if (!img || img.sceneId !== map[1] || img.imageKey !== map[2]) return notFound(res);
      res.writeHead(200, {
        ...common,
        'Content-Type': 'image/jpeg',
        'Content-Length': img.jpeg.length,
        'Cache-Control': 'private, max-age=86400, immutable',
      });
      res.end(req.method === 'HEAD' ? undefined : img.jpeg);
      return;
    }
    if (path === '/shared') return serveShared(host, req, res, common);
    const tokenArt = TABLE_PICTURE_ROUTES.tokenArt.exec(path);
    if (tokenArt)
      return await serveTokenArt(host, res, tokenArt[1]!, tokenArt[2] as 'art' | 'glyph', common);
    // An image scene's picture, while it is on the TV (all screen types on phones).
    const screenImage = TABLE_PICTURE_ROUTES.screenImage.exec(path);
    if (screenImage) {
      const screen = host.snapshot()?.screen;
      const src = screen?.kind === 'image' && screen.id === screenImage[1] ? screen.src : undefined;
      return await serveMedia(host, res, src, common);
    }
    const portrait = TABLE_PICTURE_ROUTES.portrait.exec(path);
    if (portrait) {
      const c = host
        .snapshot()
        ?.creatures.find((x) => x.kind === portrait[1] && x.id === portrait[2]);
      return await serveMedia(host, res, c?.portraitSrc, common);
    }
    const messagePicture = TABLE_PICTURE_ROUTES.messagePicture.exec(path);
    if (messagePicture) {
      const src = await host.messagePicture(
        messagePicture[1]!,
        messagePicture[2]!,
        messagePicture[3] ? Number(messagePicture[3]) : 0,
      );
      return await serveMedia(host, res, src, common);
    }
    return await serveStatic(host, res, path, req, common);
  } catch (err) {
    host.logger.warn(`table server: ${path}: ${errorMessage(err)}`);
    if (!res.headersSent) res.writeHead(500).end();
  }
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
}

/**
 * `/shared`: the shared records, for a device the table knows. The device proves it with its
 * token, the same secret that holds its claim, so a browser that merely reached the page gets
 * nothing.
 */
function serveShared(
  host: TableHttpHost,
  req: IncomingMessage,
  res: ServerResponse,
  headers: object,
): void {
  const auth = req.headers.authorization ?? '';
  const token = /^Bearer ([A-Za-z0-9_-]{1,64})$/.exec(auth)?.[1];
  if (!token || !host.knownToken(token)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
    return;
  }
  const shared = host.shared();
  const body = Buffer.from(JSON.stringify({ hash: shared.hash, records: shared.records }), 'utf8');
  res.writeHead(200, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

/** Token pictures, only for tokens some connected device can see. */
async function serveTokenArt(
  host: TableHttpHost,
  res: ServerResponse,
  tokenId: string,
  which: 'art' | 'glyph',
  headers: Record<string, string>,
): Promise<void> {
  const snapshot = host.snapshot();
  if (!snapshot) return notFound(res);
  const claims = host.claims();
  const seen = host
    .viewers()
    .some((deviceId) => visibleTokenIds(snapshot, claims, deviceId).has(tokenId));
  const token = seen ? snapshot.scene?.tokens.find((t) => t.id === tokenId) : undefined;
  return serveMedia(host, res, which === 'art' ? token?.artSrc : token?.glyphSrc, headers);
}

async function serveMedia(
  host: TableHttpHost,
  res: ServerResponse,
  src: string | undefined,
  headers: Record<string, string>,
): Promise<void> {
  const svgHeaders = {
    'Cache-Control': 'private, max-age=86400',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  };
  const glyph = src ? resolveMediaIcon(src, host.icons) : null;
  if (glyph !== null) {
    const body = Buffer.from(glyph, 'utf8');
    res.writeHead(200, {
      ...headers,
      'Content-Type': CONTENT_TYPES['.svg']!,
      'Content-Length': body.length,
      ...svgHeaders,
    });
    res.end(body);
    return;
  }
  const file = src ? resolveMediaPath(src, host.session) : null;
  const ext = file ? extname(file).toLowerCase() : '';
  if (!file || !IMAGE_EXTS.has(ext)) return notFound(res);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return notFound(res);
  res.writeHead(200, {
    ...headers,
    'Content-Type': CONTENT_TYPES[ext]!,
    'Content-Length': info.size,
    ...(ext === '.svg' ? svgHeaders : { 'Cache-Control': svgHeaders['Cache-Control'] }),
  });
  // A file that goes away or cannot be read mid-answer ends the answer; it is not thrown.
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

async function serveStatic(
  host: TableHttpHost,
  res: ServerResponse,
  path: string,
  req: IncomingMessage,
  headers: Record<string, string>,
): Promise<void> {
  const root = resolve(host.webDir);
  const relative = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
  const file = resolve(root, relative);
  if (!file.startsWith(root + sep)) return notFound(res);
  const info = await stat(file).catch(() => null);
  const ext = extname(file).toLowerCase();
  if (!info?.isFile() || !CONTENT_TYPES[ext]) return notFound(res);
  const html = ext === '.html';
  const hostHeader = req.headers.host ?? '';
  res.writeHead(200, {
    ...headers,
    'Content-Type': CONTENT_TYPES[ext]!,
    'Content-Length': info.size,
    'Cache-Control': html ? 'no-store' : 'private, max-age=31536000, immutable',
    ...(html
      ? {
          'Content-Security-Policy': [
            "default-src 'self'",
            "img-src 'self' data: blob:",
            "style-src 'self' 'unsafe-inline'",
            `connect-src 'self' ws://${hostHeader}`,
            "font-src 'self'",
            "object-src 'none'",
            "base-uri 'none'",
            "frame-ancestors 'none'",
          ].join('; '),
        }
      : {}),
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  // A file that goes away or cannot be read mid-answer ends the answer; it is not thrown.
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

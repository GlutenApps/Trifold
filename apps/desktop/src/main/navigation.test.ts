import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAppFile, isAppPage } from './navigation';

describe('isAppPage', () => {
  const built = 'file:///C:/Program%20Files/Trifold/resources/app/out/renderer/index.html';
  const dev = 'http://localhost:5173/';

  it('allows the window its own page at any route, and a reload of it', () => {
    expect(isAppPage(`${built}#/console`, built)).toBe(true);
    expect(isAppPage(`${built}#/player`, `${built}#/console`)).toBe(true);
    expect(isAppPage(built, built)).toBe(true);
    expect(isAppPage(`${dev}#/console`, dev)).toBe(true);
    expect(isAppPage('http://localhost:5173#/player', dev)).toBe(true);
  });

  it('refuses another file, origin or scheme, and anything that is not an address', () => {
    expect(isAppPage('file:///C:/Users/someone/notes.html', built)).toBe(false);
    expect(isAppPage(`${built}?x=1`, built)).toBe(false);
    expect(isAppPage('https://example.com/', built)).toBe(false);
    expect(isAppPage('http://localhost:5174/', dev)).toBe(false);
    expect(isAppPage('http://localhost:5173/other.html', dev)).toBe(false);
    expect(isAppPage('javascript:alert(1)', built)).toBe(false);
    expect(isAppPage('data:text/html,hello', built)).toBe(false);
    expect(isAppPage('', built)).toBe(false);
    expect(isAppPage('not a url', built)).toBe(false);
  });
});

describe('isAppFile', () => {
  const root = process.platform === 'win32' ? 'C:\\Trifold' : '/opt/Trifold';
  const folder = join(root, 'resources', 'app.asar', 'out', 'renderer');
  const inside = (...parts: string[]): string => pathToFileURL(join(folder, ...parts)).href;

  it('lets the built renderer load its own page and assets', () => {
    expect(isAppFile(inside('index.html'), folder)).toBe(true);
    expect(isAppFile(`${inside('index.html')}#/console`, folder)).toBe(true);
    expect(isAppFile(inside('assets', 'index-abc.js'), folder)).toBe(true);
    expect(isAppFile(inside('assets', 'font name.woff2'), folder)).toBe(true);
  });

  it('refuses any other file, a network share, and what does not parse', () => {
    expect(isAppFile(pathToFileURL(join(root, 'secret.png')).href, folder)).toBe(false);
    expect(isAppFile(pathToFileURL(join(folder, '..', 'main', 'index.js')).href, folder)).toBe(
      false,
    );
    expect(isAppFile(pathToFileURL(folder).href, folder)).toBe(false);
    expect(isAppFile(`${inside('assets')}/../../../secret.png`, folder)).toBe(false);
    expect(isAppFile(`${inside('assets')}/%2e%2e/%2e%2e/secret.png`, folder)).toBe(false);
    expect(isAppFile('file://some-host/share/a.png', folder)).toBe(false);
    expect(isAppFile('file:////some-host/share/a.png', folder)).toBe(false);
    expect(isAppFile('https://example.com/a.png', folder)).toBe(false);
    expect(isAppFile('not an address', folder)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { isAppPage } from './navigation';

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

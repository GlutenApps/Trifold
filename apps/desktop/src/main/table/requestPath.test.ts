import { describe, expect, it } from 'vitest';
import { requestPath } from './requestPath';

describe('requestPath', () => {
  it('reads the decoded path of a request target', () => {
    expect(requestPath('/')).toBe('/');
    expect(requestPath(undefined)).toBe('/');
    expect(requestPath('/ws')).toBe('/ws');
    expect(requestPath('/t/abc/art?x=1')).toBe('/t/abc/art');
    expect(requestPath('/map/s%201/k.jpg')).toBe('/map/s 1/k.jpg');
  });

  it('is null for a target that is not a URL or does not decode, where it used to throw', () => {
    expect(requestPath('//')).toBeNull();
    expect(requestPath('///')).toBeNull();
    expect(requestPath('/%')).toBeNull();
    expect(requestPath('/%E0%A4%A')).toBeNull();
  });
});

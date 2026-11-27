import { describe, expect, it } from 'vitest';
import { cleanSandboxMessage, settingFits } from '../src/lib/sandbox-messages';

describe('cleanSandboxMessage', () => {
  it('drops unknown types and non-objects', () => {
    expect(cleanSandboxMessage({ type: 'mount', code: 'x' })).toBeNull();
    expect(cleanSandboxMessage('status')).toBeNull();
    expect(cleanSandboxMessage(null)).toBeNull();
  });
  it('keeps only bounded string/number status fields', () => {
    const m = cleanSandboxMessage({ type: 'status', info: { state: { x: 1 }, name: 'a'.repeat(999), width: 10, bytes: 'big', extra: 1 } });
    expect(m).toEqual({ type: 'status', info: { name: 'a'.repeat(200), state: undefined, width: 10, height: undefined, bytes: undefined } });
  });
  it('drops a toast without a string message', () => {
    expect(cleanSandboxMessage({ type: 'toast', message: { toString: 1 } })).toBeNull();
    expect(cleanSandboxMessage({ type: 'toast', message: 'hi' })).toEqual({ type: 'toast', message: 'hi' });
  });
  it('accepts plain bounded settings only', () => {
    expect(cleanSandboxMessage({ type: 'setting', key: 'size', value: { a: [1, 'x', null] } })).toEqual({ type: 'setting', key: 'size', value: { a: [1, 'x', null] } });
    expect(cleanSandboxMessage({ type: 'setting', key: 'k', remove: true })).toEqual({ type: 'setting', key: 'k', remove: true });
    expect(cleanSandboxMessage({ type: 'setting', key: '__proto__', value: 1 })).toBeNull();
    expect(cleanSandboxMessage({ type: 'setting', key: 'a b', value: 1 })).toBeNull();
    expect(cleanSandboxMessage({ type: 'setting', key: 'k', value: new Date() })).toBeNull();
    expect(cleanSandboxMessage({ type: 'setting', key: 'k', value: NaN })).toBeNull();
    expect(cleanSandboxMessage({ type: 'setting', key: 'k', value: 'x'.repeat(17000) })).toBeNull();
  });
  it('rejects shared-reference blow-ups quickly instead of walking them', () => {
    let v: unknown = 1;
    for (let i = 0; i < 40; i++) v = { a: v, b: v };
    const t0 = Date.now();
    expect(cleanSandboxMessage({ type: 'setting', key: 'k', value: v })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(200);
  });
  it('keeps a __proto__ key inside a value as plain data', () => {
    const value = JSON.parse('{"__proto__":{"polluted":1}}');
    const m = cleanSandboxMessage({ type: 'setting', key: 'k', value });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(m?.value)).toBe(Object.prototype);
  });
  it('caps setting keys by own keys only', () => {
    const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, i]));
    expect(settingFits(full, new Map(), 'k5')).toBe(true);
    expect(settingFits(full, new Map(), 'toString')).toBe(false);
    expect(settingFits(full, new Map(), 'constructor')).toBe(false);
    expect(settingFits({ a: 1 }, new Map([['b', 1]]), 'c', 3)).toBe(true);
    expect(settingFits({ a: 1 }, new Map([['b', 1], ['c', 1]]), 'd', 3)).toBe(false);
  });
});

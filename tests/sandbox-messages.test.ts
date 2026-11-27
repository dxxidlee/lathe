import { describe, expect, it } from 'vitest';
import { cleanSandboxMessage } from '../src/lib/sandbox-messages';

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
});

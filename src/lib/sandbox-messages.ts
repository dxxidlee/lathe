/* Messages a sandboxed tool may send to the app. Kept DOM-free so it is unit-tested in Node. */

export interface SandboxMessage {
  type: 'ready' | 'status' | 'toast' | 'error' | 'setting';
  info?: { name?: string; state?: string; width?: number; height?: number; bytes?: number };
  message?: string;
  stack?: string;
  /** 'setting': the tool wrote or removed one of its settings. */
  key?: string;
  value?: unknown;
  remove?: boolean;
}

const SETTING_KEY = /^[\w.:-]{1,100}$/;
const SETTING_MAX = 16 * 1024;
const SETTING_NODES = 2000;
/** Plain JSON data only: no class instances, functions, Blobs, Maps, non-finite numbers. The node budget
    bounds the walk, which shared references would otherwise make exponential. */
function plain(v: unknown, budget = { n: SETTING_NODES }, depth = 0): boolean {
  if (--budget.n < 0 || depth > 20) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(x => plain(x, budget, depth + 1));
  if (typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return (proto === Object.prototype || proto === null) && Object.values(v as object).every(x => plain(x, budget, depth + 1));
}

/** A tool may hold at most `max` setting keys; overwriting or removing a key it already has is always fine. */
export function settingFits(saved: Record<string, unknown>, pending: Map<string, unknown>, key: string, max = 100): boolean {
  if (Object.hasOwn(saved, key) || pending.has(key)) return true;
  return Object.keys(saved).length + pending.size < max;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Trust boundary: the sandbox runs generated code, so rebuild each message from known types and bounded
    string/number fields only; anything else is dropped. */
export function cleanSandboxMessage(raw: unknown): SandboxMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  switch (d.type) {
    case 'ready': return { type: 'ready' };
    case 'status': {
      const i = (d.info && typeof d.info === 'object' ? d.info : {}) as Record<string, unknown>;
      return { type: 'status', info: { name: str(i.name, 200), state: str(i.state, 200), width: num(i.width), height: num(i.height), bytes: num(i.bytes) } };
    }
    case 'toast': { const message = str(d.message, 300); return message ? { type: 'toast', message } : null; }
    case 'error': return { type: 'error', message: str(d.message, 2000) ?? 'Unknown error', stack: str(d.stack, 4000) };
    case 'setting': {
      if (typeof d.key !== 'string' || !SETTING_KEY.test(d.key) || d.key === '__proto__') return null;
      if (d.remove === true) return { type: 'setting', key: d.key, remove: true };
      if (!plain(d.value)) return null;
      let json: string;
      try { json = JSON.stringify(d.value); } catch { return null; }
      return json.length <= SETTING_MAX ? { type: 'setting', key: d.key, value: JSON.parse(json) } : null;
    }
    default: return null;
  }
}

/* Messages a sandboxed tool may send to the app. Kept DOM-free so it is unit-tested in Node. */

export interface SandboxMessage {
  type: 'ready' | 'status' | 'toast' | 'error';
  info?: { name?: string; state?: string; width?: number; height?: number; bytes?: number };
  message?: string;
  stack?: string;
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
    default: return null;
  }
}

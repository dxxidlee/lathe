/* Storage and execution layer for user-created custom tools.
   Tools live in IDB 'settings' store under a single key. */

import { idbGet, idbSet } from './idb';
import { cloudLoadTools, cloudSaveTool, cloudDeleteTool } from './cloud-library';
import type { Asset, MountContext } from '../tools/types';
import { createSandbox } from './tool-sandbox';
import { settingFits } from './sandbox-messages';
import tokensCss from '../styles/tokens.css?raw';
import primitiveCss from '../styles/primitives.css?raw';

let _userId: string | null = null;
export function setAuthUser(userId: string | null) { _userId = userId; }

export interface ToolVersion {
  id: string;
  code: string;
  name: string;
  group: string;
  description: string;
  defaults: Array<{
    key: string; label: string; value: unknown; unit?: string;
    options?: (string | number)[]; min?: number; max?: number; step?: number;
  }>;
  createdAt: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  versionId: string | null;
  error?: string;
}

export interface CustomTool {
  id: string;
  name: string;
  group: string;
  description: string;
  defaults: ToolVersion['defaults'];
  code: string;
  createdAt: number;
  prompt: string;
  versions: ToolVersion[];
  currentVersionIndex: number;
  chat: ChatMessage[];
}

const STORE_KEY = '__custom:tools';

/** A sane custom tool id: can never equal a built-in id, an alias, a deck tab or a reserved `__` key. */
export const CUSTOM_ID = /^custom-[\w-]+$/;
/** Storage key for a custom tool's per-tool records (settings, Defaults edits, reset). Sane ids keep their
    own id, so existing data carries over; anything else gets `custom-~`, which no sane id can produce. */
export const customStoreId = (id: string) => (CUSTOM_ID.test(id) ? id : `custom-~${id}`);

function migrate(raw: any): CustomTool {
  if (raw.versions) return raw;
  const v: ToolVersion = {
    id: `v_${Date.now().toString(36)}`,
    code: raw.code || '',
    name: raw.name || 'Custom tool',
    group: raw.group || 'Offcuts',
    description: raw.description || '',
    defaults: raw.defaults || [],
    createdAt: raw.createdAt || Date.now(),
  };
  return {
    ...raw,
    versions: [v],
    currentVersionIndex: 0,
    chat: raw.prompt ? [{ role: 'user' as const, content: raw.prompt, versionId: null }] : [],
  };
}

async function loadLocalTools(): Promise<CustomTool[]> {
  const raw = await idbGet<unknown>('settings', STORE_KEY);
  // A corrupted record must never stop the app from starting.
  return (Array.isArray(raw) ? raw : []).filter(t => t && typeof t === 'object').map(migrate);
}

export async function loadCustomTools(): Promise<CustomTool[]> {
  if (_userId) {
    const cloud = await cloudLoadTools(_userId);
    if (cloud.length) return cloud.map(migrate);
  }
  // Fall back to IDB (guest mode or no cloud data yet)
  return loadLocalTools();
}

export async function saveCustomTool(tool: CustomTool): Promise<void> {
  // Always save to IDB as cache
  const all = await loadLocalTools();
  const idx = all.findIndex(t => t.id === tool.id);
  if (idx >= 0) all[idx] = tool; else all.push(tool);
  await idbSet('settings', STORE_KEY, all);
  // Also save to cloud if signed in
  if (_userId) await cloudSaveTool(_userId, tool);
}

export async function deleteCustomTool(id: string): Promise<void> {
  const all = await loadLocalTools();
  await idbSet('settings', STORE_KEY, all.filter(t => t.id !== id));
  if (_userId) await cloudDeleteTool(_userId, id);
}

export function currentVersion(tool: CustomTool): ToolVersion {
  return tool.versions[tool.currentVersionIndex] ?? tool.versions[tool.versions.length - 1];
}

export function addVersion(tool: CustomTool, v: ToolVersion): CustomTool {
  const versions = [...tool.versions, v];
  return {
    ...tool,
    versions,
    currentVersionIndex: versions.length - 1,
    name: v.name,
    group: v.group,
    description: v.description,
    defaults: v.defaults,
    code: v.code,
  };
}

export function restoreVersion(tool: CustomTool, index: number): CustomTool {
  const v = tool.versions[index];
  if (!v) return tool;
  return {
    ...tool,
    currentVersionIndex: index,
    name: v.name,
    group: v.group,
    description: v.description,
    defaults: v.defaults,
    code: v.code,
  };
}

export async function exportLibrary(): Promise<string> {
  const tools = await loadCustomTools();
  return JSON.stringify({ lathe: 'custom-tools', version: 1, exportedAt: new Date().toISOString(), tools }, null, 2);
}

export async function importLibrary(jsonStr: string): Promise<{ imported: number; skipped: number }> {
  const data = JSON.parse(jsonStr);
  if (data?.lathe !== 'custom-tools') throw new Error('Not a Lathe custom tools file');
  const incoming: any[] = Array.isArray(data.tools) ? data.tools : [];
  const existing = await loadCustomTools();
  const ids = new Set(existing.map(t => t.id));
  let imported = 0, skipped = 0;
  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object') { skipped++; continue; }
    const t = migrate(raw);
    // Re-id anything that is not a sane custom id (e.g. "bento", "__shell") so it cannot shadow a tool or a reserved key.
    if (typeof t.id !== 'string' || !CUSTOM_ID.test(t.id)) t.id = `custom-${String(t.id ?? '').replace(/[^\w-]+/g, '-').replace(/^[-_]+/, '') || Date.now().toString(36)}`;
    if (ids.has(t.id)) { skipped++; continue; }
    existing.push(t);
    ids.add(t.id);
    imported++;
  }
  await idbSet('settings', STORE_KEY, existing);
  return { imported, skipped };
}

/** Runs a saved tool in its tab with the same isolation as the Make preview: a sandboxed blob iframe with an
    opaque origin, so generated code cannot reach the app's storage, cookies or DOM (DECISIONS.md D11). */
export function mountCustomTool(tool: CustomTool, ctx: MountContext): () => void {
  const sb = createSandbox(ctx.stage, tokensCss + '\n' + primitiveCss, { inspector: true });
  let ready = false;
  const queued: Asset[] = [];
  const send = (a: Asset) => {
    const reader = new FileReader();
    reader.onload = () => sb.sendAsset({ id: a.id, name: a.name, type: a.type, dataUrl: reader.result as string });
    reader.readAsDataURL(a.blob);
  };
  const pending = new Map<string, { value?: unknown; remove?: boolean }>();
  let flushTimer = 0;
  const flush = () => {
    clearTimeout(flushTimer); flushTimer = 0;
    for (const [k, w] of pending) { if (w.remove) ctx.settings.remove(k); else ctx.settings.set(k, w.value); }
    pending.clear();
  };
  let errorEl: HTMLPreElement | null = null;
  const offMsg = sb.onMessage(msg => {
    if (msg.type === 'ready') { ready = true; sb.mount(tool.code, ctx.defaults, ctx.settings.all()); queued.splice(0).forEach(send); }
    if (msg.type === 'status') ctx.statusbar.set(msg.info ?? {});
    if (msg.type === 'toast' && msg.message) ctx.emit('toast', msg.message);
    // Written through this tab's own settings (this tool's namespace); sandbox-messages validated key and value.
    // Coalesced: a tool writing in a loop costs one record write per key per flush.
    if (msg.type === 'setting' && msg.key && (msg.remove || settingFits(ctx.settings.all(), pending, msg.key))) {
      pending.set(msg.key, msg.remove ? { remove: true } : { value: msg.value });
      flushTimer ||= window.setTimeout(flush, 300);
    }
    if (msg.type === 'error') {
      console.error(`[lathe] custom tool "${tool.id}" error`, msg.message);
      if (!errorEl) {
        errorEl = document.createElement('pre');
        errorEl.style.cssText = 'color:var(--danger);padding:1rem;white-space:pre-wrap;font-size:13px';
        ctx.stage.prepend(errorEl);
      }
      errorEl.textContent = `Custom tool error:\n${msg.message || 'Unknown error'}`;
    }
  });
  // Files dropped on the stage or sent from another tool reach the sandbox like Make's "Test with a file".
  const offAssets = ctx.assets.onChange(e => {
    if (e.type === 'load' && e.target === tool.id) { if (ready) send(e.asset); else queued.push(e.asset); }
  });
  return () => { offMsg(); offAssets(); flush(); sb.destroy(); };
}

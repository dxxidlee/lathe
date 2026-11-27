import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ToolEntry } from '../tools/registry';
import { findTool } from '../tools/registry';
import type { Asset, DefaultsManifest, EmitFn, MountContext, MountResult } from '../tools/types';
import { assets, loadAssets, loadInto, markMounted } from '../lib/assets';
import { loadSettings } from '../lib/settings';
import { changedKeys, effective, loadApplied, loadEdits, same, saveApplied, saveEdits, type Edits } from '../lib/defaults';
import { useShell } from './state';
import { resetTool } from '../lib/reset';
import { ASSET_MIME } from './Tray';
import { customStoreId } from '../lib/custom-tools';
import { BottomSheet } from './BottomSheet';
import { DefaultsPanel } from './DefaultsPanel';

type Phase = 'loading' | 'ready' | 'error';

/** Mounts a ready tool into shell-owned DOM nodes (stage, inspector) with its effective defaults.
    Editing a default saves it and remounts the tool, so the change applies at once. */
export function ToolHost({ entry, active = true, deckId }: { entry: ToolEntry; active?: boolean; deckId?: string }) {
  const shell = useShell();
  const navigate = useNavigate();
  const tabId = deckId ? `deck-${deckId}` : entry.id; // status is keyed by tab, as App.tsx names tabs
  // Per-tool records (settings, Defaults edits, reset) share one store with reserved keys; custom ids are namespaced.
  const storeId = entry.custom ? customStoreId(entry.id) : entry.id;
  const stageRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [manifest, setManifest] = useState<DefaultsManifest>([]);
  const [edits, setEdits] = useState<Edits>({});
  const [version, setVersion] = useState(0);
  const editsRef = useRef<Edits>({});
  editsRef.current = edits;
  const activeCbsRef = useRef(new Set<(a: boolean) => void>());
  const activeRef = useRef(active);
  const userRef = useRef(shell.user);

  // Cmd+E and "Reset this tool" act on the active tab; every tab stays mounted, so hand the shell refs over on switch.
  const ownExport = useRef<(() => void) | null>(null);
  const ownReset = useRef<(() => void) | null>(null);
  const claim = () => { shell.exportRef.current = ownExport.current; shell.resetToolRef.current = ownReset.current; };
  const release = () => {
    if (shell.exportRef.current === ownExport.current) shell.exportRef.current = null;
    if (shell.resetToolRef.current === ownReset.current) shell.resetToolRef.current = null;
  };

  useEffect(() => { userRef.current = shell.user; }, [shell.user]);
  useEffect(() => {
    activeRef.current = active;
    activeCbsRef.current.forEach(cb => cb(active));
    if (active) claim(); else release();
  }, [active]);

  useEffect(() => {
    const stage = stageRef.current!, inspector = inspectorRef.current!;
    let cancelled = false;
    let result: MountResult | null = null;
    let unmarkMounted: (() => void) | null = null;
    setPhase('loading'); setError('');

    const emit: EmitFn = ((event: 'send' | 'toast', a: Asset | string, target?: string) => {
      if (event === 'toast') shell.toast(String(a));
      else if (event === 'send' && typeof a === 'object' && target) {
        const t = findTool(target);
        if (!t?.load) { shell.toast(`${t?.name ?? target} is not built yet`); return; }
        shell.openTab(target);
        navigate(`/t/${target}`);
        loadInto(a, target);
      }
    }) as EmitFn;

    (async () => {
      try {
        if (resetPending.current) { resetPending.current = false; await resetTool(storeId); }
        const settingsKey = deckId ? `deck-${deckId}` : storeId;
        const [tool, settings, savedEdits, applied] = await Promise.all([
          entry.load!(), loadSettings(settingsKey), loadEdits(storeId), loadApplied(storeId), loadAssets(),
        ]);
        // For deck-{id} tabs: if settings are empty, load deck data from the cloud library
        if (deckId && !settings.get('deck', null)) {
          try {
            const { supabase } = await import('../lib/supabase');
            if (supabase) {
              const { data: { user } } = await supabase.auth.getUser();
              if (user) {
                const { cloudLoadLibrary } = await import('../lib/cloud-library');
                const lib = await cloudLoadLibrary(user.id);
                const item = lib.find(i => i.id === deckId);
                if (item?.data) {
                  const d = item.data as any;
                  delete d.thumbnail;
                  settings.set('deck', d);
                }
              }
            }
          } catch { /* proceed with empty deck */ }
        }
        if (cancelled) return;
        // Drop edits for keys the manifest no longer has.
        const known = new Set(tool.defaults.map(d => d.key));
        const live: Edits = Object.fromEntries(Object.entries(savedEdits).filter(([k]) => known.has(k)));
        const values = effective(tool.defaults, live);
        const changed = changedKeys(applied, values);
        // A changed default replaces the working value saved under the same key.
        for (const k of changed) settings.remove(k);
        void saveApplied(storeId, values);
        setManifest(tool.defaults); setEdits(live);
        const onActivate = (cb: (active: boolean) => void) => {
          activeCbsRef.current.add(cb);
          return () => activeCbsRef.current.delete(cb);
        };
        const requireAuth = (action: () => void): boolean => {
          if (userRef.current) return false;
          shell.showAuthModal(action);
          return true;
        };
        const ctx: MountContext = {
          defaults: values, changedDefaults: changed,
          stage, inspector, assets, settings, emit,
          statusbar: { set: info => shell.setStatus(info, tabId), clear: () => shell.setStatus({}, tabId) },
          onActivate, requireAuth,
        };
        ownReset.current = () => onResetTool();
        result = tool.mount(ctx);
        ownExport.current = typeof result === 'object' && result.export ? result.export : null;
        if (activeRef.current) claim();
        setPhase('ready');
        unmarkMounted = markMounted(entry.id);
      } catch (e) {
        console.error(`[lathe] ${entry.id} failed to mount`, e);
        if (!cancelled) { setError(e instanceof Error ? e.message : String(e)); setPhase('error'); }
      }
    })();

    return () => {
      cancelled = true;
      unmarkMounted?.();
      release();
      ownExport.current = null; ownReset.current = null;
      try { if (result) (typeof result === 'function' ? result : result.unmount)(); }
      catch (e) { console.error(`[lathe] ${entry.id} failed to unmount`, e); }
      stage.replaceChildren();
      inspector.replaceChildren();
      shell.setStatus({}, tabId);
    };
    // Shell callbacks are stable; remount when the tool or its defaults change.
  }, [entry.id, version]);

  const persist = async (next: Edits, remount: boolean) => {
    setEdits(next); editsRef.current = next;
    await saveEdits(storeId, next);
    if (remount) setVersion(v => v + 1);
  };
  const onEdit = (key: string, value: unknown) => {
    const d = manifest.find(x => x.key === key)!;
    const next = { ...edits };
    if (same(value, d.value)) delete next[key];
    else next[key] = { value, at: Date.now() };
    void persist(next, true);
  };
  const onResetRow = (key: string) => { const next = { ...edits }; delete next[key]; void persist(next, true); };
  const onResetAll = () => void persist({}, true);
  /** Forget this tool's working settings and Defaults edits, then reopen it as shipped. */
  // The stored data is cleared during the remount, after the old instance has unmounted (and
  // made its last writes), so nothing it saves on the way out survives the reset.
  const resetPending = useRef(false);
  const onResetTool = () => {
    resetPending.current = true;
    setEdits({}); editsRef.current = {};
    setVersion(v => v + 1);
    shell.toast(`${entry.name} reset to how it was shipped`);
  };

  // Custom tools draw their own controls inside the sandbox, so the shell inspector (Defaults only) sits behind a toggle.
  const wide = entry.custom && !shell.isMobile && !(entry.hasDefaults && shell.defaultsOpen[tabId]);
  const inspector = (
    <aside className="inspector" aria-label="Inspector" hidden={wide}>
      <div className="inspector__tool" ref={inspectorRef} />
      {!shell.isMobile && (
        <DefaultsPanel manifest={manifest} edits={edits} onEdit={onEdit}
          onResetRow={onResetRow} onResetAll={onResetAll} onResetTool={onResetTool} />
      )}
    </aside>
  );

  return (
    <>
      <section className={`stage${wide ? ' stage--full' : ''}`} aria-label={`${entry.name} stage`}>
        <div className="stage__tool" ref={stageRef} data-tool={entry.id} />
        {phase === 'loading' && <div className="stage__note">Loading {entry.name}</div>}
        {phase === 'error' && (
          <div className="stage__note stage__note--error">
            <p>{entry.name} failed to start. {error}</p>
            {Object.keys(edits).length > 0 && <button type="button" className="l-btn l-btn--primary" onClick={onResetAll}>Reset to maker's defaults</button>}
          </div>
        )}
      </section>
      {shell.isMobile ? <BottomSheet>{inspector}</BottomSheet> : inspector}
    </>
  );
}

/** Stage + inspector for tools that are not built yet. */
export function PlannedTool({ entry }: { entry: ToolEntry }) {
  const shell = useShell();
  const inspector = (
    <aside className="inspector" aria-label="Inspector">
      <section className="l-section">
        <h3 className="l-section__title">Inspector</h3>
        <p className="l-note">Controls appear when {entry.name} is built. Dropped files still land in the tray.</p>
      </section>
    </aside>
  );
  return (
    <>
      <section className="stage stage--planned" aria-label={`${entry.name} stage`}>
        <div className="planned">
          <div className="planned__group">{entry.group}</div>
          <h1 className="planned__name">{entry.name}</h1>
          <p className="planned__blurb">{entry.blurb}</p>
          <p className="planned__when tabular">Arrives in milestone {entry.milestone}</p>
        </div>
      </section>
      {shell.isMobile ? <BottomSheet>{inspector}</BottomSheet> : inspector}
    </>
  );
}

/* ---- Drop anywhere: files and tray items load into the active tool ---- */
export function useStageDrop(entry: ToolEntry | undefined) {
  const shell = useShell();
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  const hasPayload = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    return types.includes('Files') || types.includes(ASSET_MIME);
  };

  return {
    over,
    handlers: {
      onDragEnter: (e: React.DragEvent) => { if (!hasPayload(e)) return; depth.current++; setOver(true); },
      onDragOver: (e: React.DragEvent) => { if (!hasPayload(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; },
      onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); },
      onDrop: async (e: React.DragEvent) => {
        if (!hasPayload(e)) return;
        e.preventDefault();
        depth.current = 0; setOver(false);
        if (!shell.user) { shell.showAuthModal(); return; }
        const id = e.dataTransfer.getData(ASSET_MIME);
        let first: Asset | undefined = id ? assets.get(id) : undefined;
        if (!first) {
          const files = Array.from(e.dataTransfer.files);
          for (const f of files) {
            const a = await assets.add(f, { source: 'drop' });
            first ??= a;
          }
        }
        if (!first) return;
        if (entry?.load) loadInto(first, entry.id);
        else shell.toast(`Added ${first.name} to the tray`);
      },
    },
  };
}

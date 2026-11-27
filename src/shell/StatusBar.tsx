import { formatBytes, formatDims } from '../lib/format';
import { useShell } from './state';
import { useAssets } from './useAssets';
import { findTool } from '../tools/registry';

export function StatusBar() {
  const shell = useShell();
  const assets = useAssets();
  const s = shell.status;
  const t = findTool(shell.activeTabId), custom = t?.custom && t.hasDefaults && !shell.isMobile;
  const defaultsOpen = !!shell.defaultsOpen[shell.activeTabId];
  const parts = [s.name, formatDims(s.width, s.height), formatBytes(s.bytes)].filter(Boolean);
  return (
    <footer className="statusbar" role="status" style={{ fontSize: 'var(--text-meta)', color: 'var(--text-3)', height: 'var(--statusbar-h)' }}>
      <span className="statusbar__file" data-testid="status-file">{parts.length ? parts.join('  ') : 'No file'}</span>
      <span className="statusbar__state">{s.state ?? ''}</span>
      {custom && (
        <button type="button" className={`statusbar__defaults${defaultsOpen ? ' is-active' : ''}`}
          onClick={() => shell.toggleDefaults(shell.activeTabId)} aria-pressed={defaultsOpen}>
          Defaults
        </button>
      )}
      <button type="button" className={`statusbar__tray${shell.trayOpen ? ' is-active' : ''}`}
        onClick={() => shell.toggleTray()} aria-expanded={shell.trayOpen} aria-controls="tray">
        Tray <span className="tabular" data-testid="tray-count">{assets.length}</span>
      </button>
    </footer>
  );
}

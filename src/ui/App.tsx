import { useEffect, useState } from 'react';
import { TOOL_LABEL, clamp } from '../engine';
import { addFiles, api, boot, browseMedia, copyCommand, enqueue, exportNow, exportScript, get, persistLayout, pickBinary, set, startQueue, transport, usePlan, useStore } from './store';
import { Badge, Icon, dragStart } from './controls';
import { Sidebar } from './Sidebar';
import { Viewer } from './Viewer';
import { Timeline, addMarker, clearTrim, setIn, setOut } from './Timeline';
import { CommandDock, Console } from './Dock';
import { Inspector } from './Inspector';
import { Palette, commands } from './Palette';

export function App() {
  const sys = useStore((s) => s.sys); const caps = useStore((s) => s.caps); const leftW = useStore((s) => s.leftW); const rightW = useStore((s) => s.rightW);
  const consoleOpen = useStore((s) => s.consoleOpen); const palette = useStore((s) => s.palette); const toast = useStore((s) => s.toast);
  const running = useStore((s) => s.jobs.filter((j) => j.status === 'running' || j.status === 'paused').length); const queued = useStore((s) => s.jobs.filter((j) => j.status === 'queued').length);
  const { media, plan, steps, synced } = usePlan(); const [drop, setDrop] = useState(false);
  const errors = plan?.warnings.filter((w) => w.level === 'error').length ?? 0;

  useEffect(() => {
    // `--do='["Preset: Fit to 25 MB","Export Selected"]'` runs palette commands at launch, for scripted batch use.
    boot().then(async (actions) => { for (const label of actions) { commands().find((c) => c.label === label)?.run(); await new Promise((r) => setTimeout(r, 350)); } });
  }, []);
  useEffect(() => { document.body.classList.toggle('mac', sys?.platform === 'darwin'); }, [sys?.platform]);
  useEffect(() => api().onMenu((action: string) => {
    const s = get();
    if (action === 'add-media') browseMedia(); else if (action === 'export') exportNow(); else if (action === 'enqueue') enqueue(); else if (action === 'start-queue') startQueue();
    else if (action === 'palette') set({ palette: !s.palette }); else if (action === 'console') set({ consoleOpen: !s.consoleOpen });
    else if (action === 'copy-command') { if (steps.length) copyCommand(steps); } else if (action === 'export-script') { if (plan && media) exportScript(plan, steps, media.name); }
    else if (action.startsWith('tab-')) set({ tab: Number(action.slice(4)) });
  }), [plan, steps, media]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement; if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !(el as HTMLInputElement).readOnly) return;
      if (e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase(); let hit = true;
      if (k === ' ') transport.toggle(); else if (k === 'l') transport.shuttle(1); else if (k === 'k') transport.shuttle(0); else if (k === 'j') transport.shuttle(-1);
      else if (k === 'arrowleft') transport.step(e.shiftKey ? -10 : -1); else if (k === 'arrowright') transport.step(e.shiftKey ? 10 : 1);
      else if (k === 'i') setIn(); else if (k === 'o') setOut(); else if (e.altKey && (k === 'x' || e.code === 'KeyX')) clearTrim();
      else if (k === 'm') addMarker('chapter'); else if (k === 'b') addMarker('split');
      else if (k === 'home') transport.seek(0); else if (k === 'end') transport.seek(1e9);
      else if (k === 'arrowup' || k === 'arrowdown') { const s = get(); const i = s.medias.findIndex((x) => x.id === s.sel); const n = s.medias[clamp(i + (k === 'arrowup' ? -1 : 1), 0, s.medias.length - 1)]; if (n) set({ sel: n.id }); }
      else if (k === 'escape') set({ palette: false, consoleOpen: false }); else hit = false;
      if (hit) e.preventDefault();
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    let depth = 0; const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (has(e)) { depth++; setDrop(true); } }; const leave = (e: DragEvent) => { if (has(e) && --depth <= 0) { depth = 0; setDrop(false); } };
    const over = (e: DragEvent) => { if (has(e)) e.preventDefault(); };
    const dropped = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); depth = 0; setDrop(false); const paths = [...(e.dataTransfer?.files ?? [])].map((f) => api().pathFor(f)).filter(Boolean); if (paths.length) addFiles(paths); };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave); window.addEventListener('dragover', over); window.addEventListener('drop', dropped);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', over); window.removeEventListener('drop', dropped); };
  }, []);
  const split = (side: 'l' | 'r') => (e: React.PointerEvent) => { const x0 = e.clientX; const w0 = side === 'l' ? leftW : rightW; dragStart(e, (x) => set(side === 'l' ? { leftW: clamp(w0 + x - x0, 220, 460) } : { rightW: clamp(w0 - (x - x0), 300, 520) }), persistLayout); };

  return (
    <div className="app">
      <div className="titlebar">
        <button className="btn" onClick={browseMedia} title="Add media (⌘O)"><Icon n="plus" />Add Media</button>
        <span className="title">Spool</span>
        <span className="sub">{media ? `${media.name} — ${TOOL_LABEL[media.settings.tool]}` : 'FFmpeg workstation'}</span>
        <span className="spacer" />
        {sys && (caps ? <Badge tone="green">FFmpeg {caps.version.split('-')[0]}</Badge> : <Badge tone="red">FFmpeg not found</Badge>)}
        {(running > 0 || queued > 0) && <Badge tone="blue">{running} running · {queued} queued</Badge>}
        <button className="btn" onClick={() => set({ palette: true })} title="Command palette"><Icon n="search" /><span className="kbd">⌘K</span></button>
        <button className="btn" disabled={!media} onClick={() => enqueue()} title="Add to queue (⇧⌘E)"><Icon n="queue" />Queue</button>
        <button className="btn primary" disabled={!media || media.status !== 'ready' || (errors > 0 && synced)} onClick={exportNow} title="Export (⌘E)"><Icon n="export" />Export</button>
      </div>
      <div className="body" style={{ gridTemplateColumns: `${leftW}px minmax(420px, 1fr) ${rightW}px` }}>
        <div className="pane left"><Sidebar /><div className="splitter l" onPointerDown={split('l')} /></div>
        <div className="center">
          {sys && !sys.ffmpeg && <div className="banner">FFmpeg was not found on this Mac. Install it with <span className="mono" style={{ userSelect: 'text' }}>brew install ffmpeg</span>, or <button className="btn sm" onClick={() => pickBinary('ffmpeg')}>Locate ffmpeg…</button><button className="btn sm" onClick={() => pickBinary('ffprobe')}>Locate ffprobe…</button></div>}
          <Viewer plan={plan} />
          <Timeline />
          <CommandDock media={media} plan={plan} steps={steps} synced={synced} />
          {consoleOpen && <Console />}
        </div>
        <div className="pane right"><div className="splitter r" onPointerDown={split('r')} /><Inspector media={media} plan={plan} /></div>
      </div>
      {palette && <Palette />}
      {drop && <div className="drop">Drop to add media</div>}
      {toast && <div className={`toast ${toast.kind}`}><span style={{ color: toast.kind === 'err' ? 'var(--red)' : 'var(--green)' }}>●</span>{toast.text}</div>}
    </div>
  );
}

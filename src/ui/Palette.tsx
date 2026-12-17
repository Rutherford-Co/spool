import { useEffect, useMemo, useRef, useState } from 'react';
import { FILTERS, TOOL_LABEL, buildPlan, type Tool } from '../engine';
import { addFilter, allPresets, applyPreset, browseMedia, copyCommand, current, exportAll, exportNow, get, mutate, runVariant, set, startQueue, enqueue, ctxFor } from './store';
import { addMarker, clearTrim, setIn, setOut } from './Timeline';

interface Cmd { label: string; hint: string; run: () => void }
export function commands(): Cmd[] {
  const tabs = ['Probe', 'Video', 'Audio', 'Filters & Color', 'Tracks & Muxing', 'Output & Container'];
  return [
    { label: 'Add Media…', hint: '⌘O', run: browseMedia }, { label: 'Export Selected', hint: '⌘E', run: exportNow }, { label: 'Export All Items', hint: 'Batch', run: exportAll },
    { label: 'Add Selected to Queue', hint: '⇧⌘E', run: () => enqueue() }, { label: 'Start Queue', hint: '⌘↩', run: startQueue },
    { label: 'Toggle Console', hint: '⇧⌘Y', run: () => set({ consoleOpen: !get().consoleOpen }) },
    { label: 'Copy FFmpeg Command', hint: '⇧⌘C', run: () => { const m = current(); if (m) copyCommand(m.manual ?? buildPlan(m.settings, ctxFor(m, m.id)).steps.map((s) => s.args)); } },
    ...tabs.map((t, i) => ({ label: `Inspector: ${t}`, hint: `⌘${i + 1}`, run: () => set({ tab: i }) })),
    ...(['source', 'split', 'output'] as const).map((v) => ({ label: `Viewer: ${v === 'split' ? 'A/B Split' : v[0].toUpperCase() + v.slice(1)}`, hint: 'View', run: () => set({ view: v }) })),
    ...(Object.keys(TOOL_LABEL) as Tool[]).map((t) => ({ label: `Mode: ${TOOL_LABEL[t]}`, hint: 'Tool', run: () => { mutate((s) => { s.tool = t; }); set({ tab: 5 }); } })),
    ...FILTERS.map((f) => ({ label: `Add Filter: ${f.label}`, hint: f.ff, run: () => addFilter(f.type) })),
    { label: 'Extract Audio Track(s) Now', hint: 'Audio', run: () => runVariant((s) => { s.tool = 'extractAudio'; s.audio.codec = 'copy'; }) },
    { label: 'Strip All Audio', hint: '-an', run: () => mutate((s) => { s.audio.disabled = true; }) },
    { label: 'Strip All Metadata', hint: '-map_metadata -1', run: () => mutate((s) => { s.meta.strip = true; }) },
    { label: 'Set In Point', hint: 'I', run: setIn }, { label: 'Set Out Point', hint: 'O', run: setOut }, { label: 'Clear Trim', hint: '⌥X', run: clearTrim },
    { label: 'Add Split Marker', hint: 'B', run: () => addMarker('split') }, { label: 'Add Chapter Marker', hint: 'M', run: () => addMarker('chapter') },
    ...allPresets().map((p) => ({ label: `Preset: ${p.name}`, hint: p.category, run: () => applyPreset(p) })),
  ];
}
const score = (label: string, q: string): number => {
  const l = label.toLowerCase(); if (!q) return 1; if (l.includes(q)) return 100 - l.indexOf(q);
  let i = 0; for (const ch of l) if (ch === q[i]) i++; return i === q.length ? 10 : 0;
};
export function Palette() {
  const [q, setQ] = useState(''); const [idx, setIdx] = useState(0); const list = useRef<HTMLDivElement>(null);
  const all = useMemo(commands, []); const query = q.trim().toLowerCase();
  const hits = useMemo(() => all.map((c) => ({ c, s: score(c.label, query) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c).slice(0, 60), [all, query]);
  useEffect(() => setIdx(0), [query]);
  useEffect(() => { list.current?.children[idx]?.scrollIntoView({ block: 'nearest' }); }, [idx]);
  const close = () => set({ palette: false }); const run = (c?: Cmd) => { close(); c?.run(); };
  return (
    <div className="scrim" onMouseDown={close}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input autoFocus placeholder="Type a command, preset, filter or mode…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(Math.min(hits.length - 1, idx + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(Math.max(0, idx - 1)); }
          else if (e.key === 'Enter') run(hits[idx]); else if (e.key === 'Escape') close();
        }} />
        <div className="list" ref={list}>
          {hits.map((c, i) => <div key={c.label} className={`opt${i === idx ? ' on' : ''}`} onMouseEnter={() => setIdx(i)} onClick={() => run(c)}>{c.label}<small>{c.hint}</small></div>)}
          {!hits.length && <div className="empty">No matching commands</div>}
        </div>
      </div>
    </div>
  );
}

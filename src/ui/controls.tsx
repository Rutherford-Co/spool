import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { clamp } from '../engine';

const PATHS: Record<string, string> = {
  plus: 'M8 3v10M3 8h10', x: 'M4 4l8 8M12 4l-8 8', play: 'M5 3.5v9l7.5-4.5z', pause: 'M5 3.5v9M11 3.5v9', stop: 'M4.5 4.5h7v7h-7z',
  prev: 'M10.5 4 6 8l4.5 4M5 4v8', next: 'M5.5 4 10 8l-4.5 4M11 4v8', chev: 'M6 4l4 4-4 4', up: 'M4 10l4-4 4 4', down: 'M4 6l4 4 4-4',
  export: 'M8 10V2.5M5 5l3-3 3 3M3 9.5V13h10V9.5', queue: 'M3 4h10M3 8h10M3 12h6', terminal: 'M2.5 3.5h11v9h-11zM5 6.5 7 8 5 9.5M8.5 10h2.5',
  copy: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7', script: 'M4 2.5h6l2.5 2.5v8.5H4zM6 8h4M6 10.5h4', search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5l3 3',
  info: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM8 7.5v3.5M8 5.2v.1', video: 'M2.5 4.5h8v7h-8zM10.5 7l3-2v6l-3-2', audio: 'M3 6.5v3M5.5 4.5v7M8 3v10M10.5 5.5v5M13 7v2',
  filters: 'M3 4.5h10M3 8h10M3 11.5h10M6 3.3v2.4M10.5 6.8v2.4M5 10.3v2.4', tracks: 'M2.5 4h11M2.5 8h11M2.5 12h11M5 2.8v2.4M9.5 6.8v2.4M7 10.8v2.4',
  output: 'M3 3.5h10v9H3zM3 6.5h10M5.5 9.5h5', folder: 'M2.5 4.5h4l1.2 1.5h5.8v6.5h-11z', trash: 'M3.5 4.5h9M6 4.5V3h4v1.5M5 4.5l.5 8h5l.5-8',
  grip: 'M6 4v.1M6 8v.1M6 12v.1M10 4v.1M10 8v.1M10 12v.1', eye: 'M1.8 8S4 4 8 4s6.2 4 6.2 4-2.2 4-6.2 4-6.2-4-6.2-4zM8 9.6A1.6 1.6 0 1 0 8 6.400001a1.6 1.6 0 0 0 0 3.2z',
  camera: 'M2.5 5h2.5l1-1.5h4L11 5h2.5v7.500001h-11zM8 10.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', cut: 'M4.5 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM4.5 12.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5.8 5.8 13 12M5.8 10.2 13 4',
  bookmark: 'M4.5 2.5h7v11L8 10.500001l-3.5 3z', save: 'M3 3h8l2 2v8H3zM5.500001 3v3.5h4V3M5.5 13V9.5h5V13', reset: 'M3.5 8a4.5 4.5 0 1 1 1.4 3.2M3.5 12V8.900001h3.1',
  reveal: 'M9.500001 3.500001H12.5v3M12.5 3.5 8 8M11 9.500001V12.5H3.5V5H6.500001', wand: 'M3 13 10 6M9 3v2M8 4h2M12.500001 6.5v2M11.5 7.5h2M5 3.500001v1',
};
export function Icon({ n, style }: { n: string; style?: CSSProperties }) {
  return <svg className="ic" viewBox="0 0 16 16" style={style}><path d={PATHS[n] ?? ''} fill={n === 'play' || n === 'stop' ? 'currentColor' : 'none'} /></svg>;
}

export function Segmented<T extends string>({ value, options, onChange, full }: { value: T; options: [T, string][]; onChange: (v: T) => void; full?: boolean }) {
  return <div className={`seg${full ? ' full' : ''}`}>{options.map(([v, l]) => <button key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)} title={l}>{l}</button>)}</div>;
}
export function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button className={`switch${on ? ' on' : ''}`} role="switch" aria-checked={on} onClick={() => onChange(!on)} />;
}
export function Select<T extends string>({ value, options, onChange, disabledOf }: { value: T; options: [T, string][]; onChange: (v: T) => void; disabledOf?: (v: T) => boolean }) {
  return <select className="field" value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v} disabled={disabledOf?.(v)}>{l}</option>)}</select>;
}
export function Text({ value, onChange, placeholder, mono }: { value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean }) {
  const [v, setV] = useState(value); useEffect(() => setV(value), [value]);
  return <input className={`field${mono ? ' mono' : ''}`} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onChange(v)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }} />;
}

interface NumProps { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; def?: number; unit?: string; width?: number; slider?: boolean }
/** Scrubbable numeric field: drag horizontally to change, click to type, double-click to reset. */
export function Num({ value, onChange, min = -Infinity, max = Infinity, step = 1, def, unit, width, slider }: NumProps) {
  const [text, setText] = useState<string | null>(null); const ref = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const fix = (v: number) => clamp(Math.round(v / step) * step, min, max);
  const show = (v: number) => (Number.isInteger(v) && digits === 0 ? String(v) : v.toFixed(digits));
  const commit = () => { if (text !== null) { const n = Number(text); if (text.trim() !== '' && !isNaN(n)) onChange(fix(n)); setText(null); } };
  const pct = isFinite(min) && isFinite(max) ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="numf" style={{ width, flex: width ? 'none' : 1 }}>
      {slider && isFinite(min) && isFinite(max) && <input type="range" className="slider" min={min} max={max} step={step} value={value} style={{ ['--p' as string]: `${pct}%`, marginRight: 8 }} onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => def !== undefined && onChange(def)} />}
      <input ref={ref} className="field" style={slider ? { width: 58, flex: 'none' } : undefined} value={text ?? show(value)} readOnly={text === null}
        onPointerDown={(e) => { if (text !== null) return; drag.current = { x: e.clientX, v: value, moved: false }; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; const dx = e.clientX - d.x; if (Math.abs(dx) > 3) d.moved = true; if (d.moved) onChange(fix(d.v + Math.round(dx / 2) * step * (e.shiftKey ? 10 : 1))); }}
        onPointerUp={() => { const d = drag.current; drag.current = null; if (d && !d.moved) { setText(show(value)); requestAnimationFrame(() => ref.current?.select()); } }}
        onDoubleClick={() => { if (def !== undefined) { setText(null); onChange(def); ref.current?.blur(); } }}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { commit(); ref.current?.blur(); } else if (e.key === 'Escape') { setText(null); ref.current?.blur(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setText(null); onChange(fix(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))); } }} />
      {unit && <span className="unit">{unit}</span>}
    </div>
  );
}

export function Row({ label, children, disabled, title }: { label: string; children: ReactNode; disabled?: boolean; title?: string }) {
  return <div className={`row${disabled ? ' dis' : ''}`} title={title}><label>{label}</label><div className="ctl">{children}</div></div>;
}
const openState: Record<string, boolean> = {};
export function Group({ title, children, extra, id, closed }: { title: string; children: ReactNode; extra?: ReactNode; id?: string; closed?: boolean }) {
  const key = id ?? title; const [open, setOpen] = useState(openState[key] ?? !closed);
  return (
    <section className={`group${open ? ' open' : ''}`}>
      <header onClick={() => { openState[key] = !open; setOpen(!open); }}><svg className="ic chev" viewBox="0 0 16 16"><path d={PATHS.chev} /></svg>{title}{extra && <span className="extra" onClick={(e) => e.stopPropagation()}>{extra}</span>}</header>
      {open && <div className="gbody">{children}</div>}
    </section>
  );
}
export function Badge({ children, tone }: { children: ReactNode; tone?: string }) { return <span className={`badge ${tone ?? ''}`}>{children}</span>; }
export const badgeTone = (b: string) => (b === 'VideoToolbox' ? 'blue' : b === 'Lossless Copy' ? 'green' : b === '10-Bit' ? 'purple' : b === 'HDR10' || b === 'HLG' ? 'amber' : b === '2-Pass' ? 'teal' : '');

export function AnchorGrid({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <div className="anchor">{['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'].map((a) => <button key={a} className={a === value ? 'on' : ''} onClick={() => onChange(a)} />)}</div>;
}
export function PathField({ value, onPick, onClear, placeholder }: { value: string; onPick: () => void; onClear?: () => void; placeholder?: string }) {
  return (
    <>
      <input className="field" readOnly value={value ? value.split(/[\\/]/).pop() : ''} placeholder={placeholder ?? 'None'} title={value} onClick={onPick} />
      <button className="btn sm icon" onClick={onPick} title="Choose…"><Icon n="folder" /></button>
      {onClear && value && <button className="btn sm icon ghost" onClick={onClear} title="Clear"><Icon n="x" /></button>}
    </>
  );
}

/** Popup menu anchored to a button. */
export function Menu({ anchor, onClose, children }: { anchor: DOMRect; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null); const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 4 });
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - r.width - 8)), top: anchor.bottom + 4 + r.height > window.innerHeight - 8 ? Math.max(8, anchor.top - r.height - 4) : anchor.bottom + 4 });
  }, [anchor]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    setTimeout(() => window.addEventListener('mousedown', h)); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [onClose]);
  return <div ref={ref} className="menu" style={pos} onClick={onClose}>{children}</div>;
}
export function Ring({ pct, status }: { pct: number; status: string }) {
  const c = 2 * Math.PI * 8.5;
  return <svg className={`ring ${status}`} viewBox="0 0 22 22"><circle className="bg" cx="11" cy="11" r="8.5" /><circle className="fg" cx="11" cy="11" r="8.5" strokeDasharray={c} strokeDashoffset={c * (1 - clamp(status === 'done' ? 1 : pct, 0, 1))} /></svg>;
}
/** Pointer drag helper: calls `move` with client coords until release. */
export function dragStart(e: React.PointerEvent, move: (x: number, y: number, ev: PointerEvent) => void, end?: () => void) {
  e.preventDefault(); e.stopPropagation();
  const mv = (ev: PointerEvent) => move(ev.clientX, ev.clientY, ev);
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); end?.(); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}

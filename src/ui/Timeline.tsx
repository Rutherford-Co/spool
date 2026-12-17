import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clamp, clock, parseTime, timecode, uid } from '../engine';
import { durOf, fpsOf, getPb, mutate, transport, useCurrent, usePb, type MediaItem } from './store';
import { Icon, Segmented, Text, dragStart } from './controls';

export const setIn = () => mutate((s, m) => { const t = getPb().t; const d = durOf(m); s.trim.enabled = true; s.trim.in = t; if (!(s.trim.out > t)) s.trim.out = d; });
export const setOut = () => mutate((s) => { const t = getPb().t; s.trim.enabled = true; s.trim.out = t; if (s.trim.in >= t) s.trim.in = 0; });
export const clearTrim = () => mutate((s, m) => { s.trim.enabled = false; s.trim.in = 0; s.trim.out = durOf(m); });
export const addMarker = (kind: 'split' | 'chapter') => mutate((s) => {
  const t = getPb().t; if (s.markers.some((k) => k.kind === kind && Math.abs(k.time - t) < 0.02)) return;
  const n = s.markers.filter((k) => k.kind === 'chapter').length + 1;
  s.markers.push({ id: uid('k'), time: t, kind, title: kind === 'chapter' ? `Chapter ${n}` : '' }); s.markers.sort((a, b) => a.time - b.time);
});

export function Timeline() {
  const media = useCurrent();
  if (!media || media.status !== 'ready' || !(durOf(media) > 0)) return null;
  return <TimelineInner media={media} />;
}
function TimelineInner({ media }: { media: MediaItem }) {
  const t = usePb((p) => p.t); const playing = usePb((p) => p.playing);
  const dur = durOf(media); const fps = fpsOf(media); const s = media.settings; const [zoom, setZoom] = useState(1); const [vw, setVw] = useState(800);
  const scroll = useRef<HTMLDivElement>(null); const canvas = useRef<HTMLCanvasElement>(null);
  const W = Math.max(vw, vw * zoom); const pps = W / dur; const x = (time: number) => time * pps;
  const tIn = s.trim.enabled ? s.trim.in : 0; const tOut = s.trim.enabled && s.trim.out > tIn ? s.trim.out : dur;

  useLayoutEffect(() => { const el = scroll.current!; const ro = new ResizeObserver(() => setVw(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);
  useEffect(() => {
    const c = canvas.current!; const dpr = window.devicePixelRatio || 1; const el = scroll.current!;
    const draw = () => {
      const left = el.scrollLeft; c.width = vw * dpr; c.height = 22 * dpr; c.style.width = `${vw}px`; c.style.transform = `translateX(${left}px)`;
      const g = c.getContext('2d')!; g.scale(dpr, dpr); g.clearRect(0, 0, vw, 22);
      const steps = [1 / fps, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]; const major = steps.find((st) => st * pps >= 80) ?? 3600; const minor = major / 5;
      g.font = '10px -apple-system, "SF Pro Text", sans-serif'; g.textBaseline = 'top';
      for (let k = Math.floor(left / pps / minor); k * minor * pps < left + vw; k++) {
        const px = Math.round(k * minor * pps - left) + 0.5; const isMajor = k % 5 === 0;
        g.strokeStyle = isMajor ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.12)'; g.beginPath(); g.moveTo(px, isMajor ? 10 : 16); g.lineTo(px, 22); g.stroke();
        if (isMajor) { g.fillStyle = 'rgba(235,235,245,0.55)'; g.fillText(major < 1 ? timecode(k * minor, fps) : clock(k * minor), px + 4, 2); }
      }
    };
    draw(); el.addEventListener('scroll', draw); return () => el.removeEventListener('scroll', draw);
  }, [vw, pps, fps]);
  useEffect(() => { // keep the playhead in view during playback
    const el = scroll.current; if (!el || !playing) return; const px = x(t);
    if (px < el.scrollLeft || px > el.scrollLeft + vw - 30) el.scrollLeft = Math.max(0, px - 60);
  });
  const timeAt = (clientX: number) => { const el = scroll.current!; return clamp((clientX - el.getBoundingClientRect().left + el.scrollLeft) / pps, 0, dur); };
  const snap = (time: number) => Math.round(time * fps) / fps;
  const onWheel = (e: React.WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const el = scroll.current!; const at = timeAt(e.clientX); const nz = clamp(zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 80); setZoom(nz);
    requestAnimationFrame(() => { el.scrollLeft = at * (Math.max(vw, vw * nz) / dur) - (e.clientX - el.getBoundingClientRect().left); });
  };
  const dragHandle = (which: 'in' | 'out') => (e: React.PointerEvent) => dragStart(e, (cx) => {
    const time = snap(timeAt(cx)); transport.seek(time);
    mutate((st) => { st.trim.enabled = true; if (which === 'in') st.trim.in = Math.min(time, (st.trim.out > 0 ? st.trim.out : dur) - 1 / fps); else st.trim.out = Math.max(time, st.trim.in + 1 / fps); });
  });
  const edit = (which: 'in' | 'out') => (val: string) => { const v = parseTime(val, fps); if (v === null) return; mutate((st) => { st.trim.enabled = true; st.trim[which] = clamp(v, 0, dur); }); };

  return (
    <div className="tl">
      <div className="tlbar">
        <button className="btn sm" title="Set In point (I)" onClick={setIn}>In</button>
        <div style={{ width: 104, flex: 'none' }}><Text mono value={timecode(tIn, fps)} onChange={edit('in')} /></div>
        <button className="btn sm" title="Set Out point (O)" onClick={setOut}>Out</button>
        <div style={{ width: 104, flex: 'none' }}><Text mono value={timecode(tOut, fps)} onChange={edit('out')} /></div>
        <span className="stat">Length <b className="mono">{timecode(tOut - tIn, fps)}</b></span>
        {s.trim.enabled && <button className="btn sm ghost" onClick={clearTrim} title="Clear trim (⌥X)"><Icon n="reset" />Clear</button>}
        <Segmented value={s.trim.mode} options={[['keyframe', 'Lossless Keyframe Cut'], ['accurate', 'Frame-Accurate']]}
          onChange={(m) => mutate((st) => { st.trim.mode = m; if (m === 'keyframe') { st.video.codec = 'copy'; st.audio.codec = 'copy'; } })} />
        <span style={{ flex: 1 }} />
        <button className="btn sm" title="Add split marker at playhead (B)" onClick={() => addMarker('split')}><Icon n="cut" />Split</button>
        <button className="btn sm" title="Add chapter marker at playhead (M)" onClick={() => addMarker('chapter')}><Icon n="bookmark" />Chapter</button>
        <input type="range" className="slider" style={{ flex: 'none', width: 90, ['--p' as string]: `${((zoom - 1) / 79) * 100}%` }} min={1} max={80} step={0.1} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} onDoubleClick={() => setZoom(1)} title="Zoom (⌘ scroll)" />
      </div>
      <div className="tlscroll" ref={scroll} onWheel={onWheel}>
        <div className="tlinner" style={{ width: W }} onPointerDown={(e) => { transport.seek(snap(timeAt(e.clientX))); dragStart(e, (cx) => transport.seek(snap(timeAt(cx)))); }}>
          <canvas className="ruler" ref={canvas} />
          <div className="track">{media.wave && <img src={media.wave} draggable={false} />}</div>
          {s.trim.enabled && <>
            <div className="shade" style={{ left: 0, width: x(tIn) }} /><div className="shade" style={{ left: x(tOut), right: 0 }} />
            <div className="range" style={{ left: x(tIn), width: x(tOut) - x(tIn) }} />
          </>}
          <div className="handle in" style={{ left: x(tIn) + (s.trim.enabled ? 0 : 9), opacity: s.trim.enabled ? 1 : 0.35 }} onPointerDown={dragHandle('in')} title="In point" />
          <div className="handle out" style={{ left: x(tOut) - (s.trim.enabled ? 0 : 9), opacity: s.trim.enabled ? 1 : 0.35 }} onPointerDown={dragHandle('out')} title="Out point" />
          {s.markers.map((k) => (
            <div key={k.id} className={`marker ${k.kind}`} style={{ left: x(k.time) }} title={`${k.kind === 'split' ? 'Split' : k.title || 'Chapter'} · ${timecode(k.time, fps)}\nDrag to move · double-click to delete`}
              onDoubleClick={(e) => { e.stopPropagation(); mutate((st) => { st.markers = st.markers.filter((y) => y.id !== k.id); }); }}
              onPointerDown={(e) => { transport.seek(k.time); dragStart(e, (cx) => { const time = snap(timeAt(cx)); transport.seek(time); mutate((st) => { const mk = st.markers.find((y) => y.id === k.id); if (mk) mk.time = time; }); }); }} />
          ))}
          <div className="playhead" style={{ left: x(t) }} />
        </div>
      </div>
    </div>
  );
}

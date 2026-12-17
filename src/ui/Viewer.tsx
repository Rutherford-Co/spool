import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clamp, even, previewArgs, sourceDims, timecode, clock, type Plan } from '../engine';
import { api, browseMedia, buildProxy, ctxFor, durOf, fpsOf, getPb, mediaUrl, mutate, runVariant, set, setPb, transport, useCurrent, usePb, useStore, type MediaItem } from './store';
import { Badge, Icon, Segmented, Select, badgeTone, dragStart } from './controls';

const GUIDES: [string, string][] = [['none', 'No Guides'], ['safe', 'Title / Action Safe'], ['16:9', '16:9'], ['9:16', '9:16 Vertical'], ['1:1', '1:1 Square'], ['4:5', '4:5 Portrait'], ['2.39:1', '2.39:1 Scope']];

export function Viewer({ plan }: { plan: Plan | null }) {
  const media = useCurrent(); const view = useStore((s) => s.view); const guides = useStore((s) => s.guides); const wipe = useStore((s) => s.wipe);
  const selFilter = useStore((s) => s.selFilter); const hasFF = useStore((s) => !!s.sys?.ffmpeg);
  const playing = usePb((p) => p.playing); const t = usePb((p) => p.t); const rate = usePb((p) => p.rate);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null); const video = useRef<HTMLVideoElement>(null); const rev = useRef<number>(0);
  const [box, setBox] = useState({ w: 0, h: 0 }); const [out, setOut] = useState<{ url: string; key: string } | null>(null); const [busy, setBusy] = useState(false); const [outErr, setOutErr] = useState('');
  const v = media?.info?.streams.find((x) => x.type === 'video' && !x.attachedPic); const src = sourceDims(v); const fps = fpsOf(media); const dur = durOf(media);
  const url = media ? mediaUrl(media.proxyState === 'ready' && media.proxy ? media.proxy : media.path) : '';

  useLayoutEffect(() => {
    const el = stageEl; if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); setBox({ w: el.clientWidth, h: el.clientHeight }); return () => ro.disconnect();
  }, [stageEl]);
  // transport wiring
  useEffect(() => {
    const el = () => video.current; const stopRev = () => { cancelAnimationFrame(rev.current); rev.current = 0; };
    transport.seek = (x) => { const e = el(); const c = clamp(x, 0, dur || 1e9); if (e && isFinite(c)) e.currentTime = c; setPb({ t: c }); };
    transport.toggle = () => { const e = el(); if (!e) return; stopRev(); if (e.paused) { e.playbackRate = 1; setPb({ rate: 1 }); e.play().catch(() => undefined); } else e.pause(); };
    transport.step = (n) => { const e = el(); if (!e) return; stopRev(); e.pause(); transport.seek((Math.round(getPb().t * fps) + n) / fps + 0.0001); };
    transport.shuttle = (dir) => {
      const e = el(); if (!e) return; const cur = getPb();
      if (dir === 0) { stopRev(); e.pause(); setPb({ rate: 1, playing: false }); return; }
      if (dir === 1) { stopRev(); const r = !e.paused && cur.rate > 0 ? Math.min(8, cur.rate * 2) : 1; e.playbackRate = r; setPb({ rate: r }); e.play().catch(() => undefined); return; }
      // Reverse shuttle: HTML video cannot play backwards, so step the playhead.
      e.pause(); const r = rev.current && cur.rate < 0 ? Math.max(-8, cur.rate * 2) : -1; setPb({ rate: r, playing: true }); stopRev();
      let last = performance.now();
      const tick = (now: number) => {
        const nt = getPb().t + ((now - last) / 1000) * getPb().rate; last = now;
        if (nt <= 0) { transport.seek(0); setPb({ playing: false, rate: 1 }); rev.current = 0; return; }
        e.currentTime = nt; setPb({ t: nt }); rev.current = requestAnimationFrame(tick);
      };
      rev.current = requestAnimationFrame(tick);
    };
    return stopRev;
  }, [dur, fps, media?.id]);
  useEffect(() => { setPb({ t: 0, playing: false, rate: 1 }); setOut(null); setOutErr(''); }, [media?.id]);
  useEffect(() => {
    if (!playing || getPb().rate < 0) return; let raf = 0;
    const loop = () => { const e = video.current; if (e) setPb({ t: e.currentTime }); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf);
  }, [playing]);

  // processed frame from ffmpeg for the output side
  const fkey = media ? JSON.stringify(media.settings.filters) : '';
  useEffect(() => {
    if (!media || !v || !hasFF || view === 'source' || playing || media.status !== 'ready') return;
    const key = `${media.id}|${fkey}|${t.toFixed(3)}`; if (out?.key === key) return;
    const h = setTimeout(async () => {
      setBusy(true);
      const r = await api().capture(`pv:${media.id}`, previewArgs(media.settings, ctxFor(media), t, 1280));
      if (r.data) { setOut({ url: `data:image/jpeg;base64,${r.data}`, key }); setOutErr(''); } else if (r.error !== 'superseded') setOutErr(r.error ?? 'Preview failed');
      if (r.error !== 'superseded') setBusy(false);
    }, 180);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media?.id, media?.status, fkey, t, view, playing, hasFF]);

  const dims = view === 'output' && plan?.dims ? plan.dims : src ?? { w: 16, h: 9 };
  const rect = useMemo(() => {
    const pad = 28; const aw = Math.max(10, box.w - pad * 2), ah = Math.max(10, box.h - pad * 2);
    const sc = Math.min(aw / dims.w, ah / dims.h); const w = dims.w * sc, h = dims.h * sc;
    return { w, h, left: (box.w - w) / 2, top: (box.h - h) / 2, sc };
  }, [box, dims.w, dims.h]);
  const crop = media?.settings.filters.find((f) => f.id === selFilter && f.type === 'crop' && f.enabled);
  const showOut = view !== 'source' && !!v && !playing && !!out;

  if (!media) return (
    <div className="stage" ref={setStageEl}>
      <div className="welcome">
        <svg width="56" height="56" viewBox="0 0 56 56"><circle cx="28" cy="28" r="25" fill="none" stroke="rgba(255,255,255,.16)" strokeWidth="2" /><circle cx="28" cy="28" r="9" fill="none" stroke="#0A84FF" strokeWidth="2" /><path d="M28 3v10M28 43v10M3 28h10M43 28h10" stroke="rgba(255,255,255,.16)" strokeWidth="2" strokeLinecap="round" /></svg>
        <h1>Drop media to begin</h1>
        <p>Transcode, trim, filter, remux and package with every control mapped to a real FFmpeg argument.</p>
        <button className="btn primary" onClick={browseMedia}><Icon n="plus" />Add Media…</button>
        <p style={{ marginTop: 16 }}><kbd>⌘O</kbd> add · <kbd>⌘K</kbd> commands · <kbd>⌘E</kbd> export</p>
      </div>
    </div>
  );
  return (
    <>
      <div className="vbar">
        <Segmented value={view} options={[['source', 'Source'], ['split', 'A/B Split'], ['output', 'Output']]} onChange={(x) => set({ view: x })} />
        <div style={{ width: 150 }}><Select value={guides} options={GUIDES} onChange={(g) => set({ guides: g })} /></div>
        <span style={{ flex: 1 }} />
        {plan?.badges.map((b) => <Badge key={b} tone={badgeTone(b)}>{b}</Badge>)}
        {src && <span className="stat num"><b>{src.w}×{src.h}</b>{plan?.dims && (plan.dims.w !== src.w || plan.dims.h !== src.h) ? <> → <b>{plan.dims.w}×{plan.dims.h}</b></> : null}</span>}
        <button className="btn sm" title="Export the current frame as PNG" disabled={!v} onClick={() => runVariant((s) => { s.tool = 'frame'; s.frame = { format: 'png', time: getPb().t }; })}><Icon n="camera" />Snapshot</button>
      </div>
      <div className="stage" ref={setStageEl}>
        <div className="frame" style={{ width: rect.w, height: rect.h, left: rect.left, top: rect.top }}>
          {media.status === 'ready' && (
            <video ref={video} key={url} src={url} preload="auto" playsInline style={{ visibility: view === 'output' && showOut ? 'hidden' : 'visible' }}
              onPlay={() => setPb({ playing: true })} onPause={() => { if (!rev.current) setPb({ playing: false }); }} onSeeked={(e) => { if (!getPb().playing) setPb({ t: e.currentTarget.currentTime }); }}
              onEnded={() => setPb({ playing: false })} onError={() => buildProxy(media)}
              onLoadedMetadata={(e) => { if (v && !e.currentTarget.videoWidth) buildProxy(media); /* audio decoded but the video codec did not */ }} />
          )}
          {!v && media.status === 'ready' && <div className="audioonly" style={{ backgroundImage: media.wave ? `url(${media.wave})` : undefined }}>{!media.wave && <Icon n="audio" style={{ width: 40, height: 40, opacity: 0.3 }} />}</div>}
          {showOut && <div className="outwrap" style={view === 'split' ? { clipPath: `inset(0 0 0 ${wipe * 100}%)` } : undefined}><img className="out" src={out!.url} draggable={false} /></div>}
          {view === 'split' && v && <>
            <span className="vlabel" style={{ left: 8 }}>SOURCE</span><span className="vlabel" style={{ right: 8 }}>{playing ? 'OUTPUT · PAUSE TO RENDER' : 'OUTPUT'}</span>
            {showOut && <div className="wipe" style={{ left: `${wipe * 100}%` }} onDoubleClick={() => set({ wipe: 0.5 })} onPointerDown={(e) => dragStart(e, (x) => set({ wipe: clamp((x - (stageEl!.getBoundingClientRect().left + rect.left)) / rect.w, 0.02, 0.98) }))} />}
          </>}
          {guides === 'safe' && <><div className="guide" style={{ inset: '3.5%' }} /><div className="guide" style={{ inset: '5%', borderStyle: 'dashed' }} /></>}
          {guides.includes(':') && (() => {
            const [a, b] = guides.split(':').map(Number); const ar = a / b; const far = rect.w / rect.h;
            const w = ar < far ? (ar / far) * 100 : 100, h = ar < far ? 100 : (far / ar) * 100;
            return <div className="guide dim" style={{ width: `${w}%`, height: `${h}%`, left: `${(100 - w) / 2}%`, top: `${(100 - h) / 2}%` }} />;
          })()}
          {crop && src && view !== 'output' && <CropBox p={crop.p} src={src} sc={rect.sc} id={crop.id} />}
          {media.proxyState === 'building' && <div className="veil"><div><div className="spin" style={{ margin: '0 auto 10px' }} />Building preview proxy… <span className="num">{Math.round(media.proxyPct * 100)}%</span><div className="stat" style={{ marginTop: 4 }}>The source codec is not playable in the viewer. Exports always use the original file.</div></div></div>}
          {media.proxyState === 'failed' && <div className="veil"><div>Preview unavailable for this file.<div className="stat" style={{ marginTop: 4 }}>Inspection and export still work.</div></div></div>}
          {media.status === 'probing' && <div className="veil"><div className="spin" /></div>}
          {media.status === 'error' && <div className="veil"><div>Could not read this file<div className="stat" style={{ marginTop: 4 }}>{media.error}</div></div></div>}
        </div>
        {busy && view !== 'source' && !playing && <div className="spin" style={{ position: 'absolute', right: 14, bottom: 14 }} />}
        {outErr && view !== 'source' && !playing && <div className="vlabel" style={{ bottom: 10, top: 'auto', left: 10, right: 10, color: '#FF8A82', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Preview: {outErr.split('\n').pop()}</div>}
      </div>
      <Transport media={media} t={t} playing={playing} rate={rate} fps={fps} dur={dur} />
    </>
  );
}

function Transport({ media, t, playing, rate, fps, dur }: { media: MediaItem; t: number; playing: boolean; rate: number; fps: number; dur: number }) {
  const v = media.info?.streams.find((x) => x.type === 'video' && !x.attachedPic);
  return (
    <div className="transport">
      <div className="bigtc tc" title="HH:MM:SS:FF">{timecode(t, fps)}</div>
      <button className="btn icon ghost" title="Previous frame (←)" onClick={() => transport.step(-1)}><Icon n="prev" /></button>
      <button className="btn icon" title="Play / Pause (Space)" onClick={() => transport.toggle()}><Icon n={playing ? 'pause' : 'play'} /></button>
      <button className="btn icon ghost" title="Next frame (→)" onClick={() => transport.step(1)}><Icon n="next" /></button>
      {rate !== 1 && <Badge tone="amber">{rate}×</Badge>}
      <span className="stat"><span className="kbd">J</span> <span className="kbd">K</span> <span className="kbd">L</span> shuttle</span>
      <span style={{ flex: 1 }} />
      <span className="stat">Frame <b>{Math.round(t * fps)}</b>{v?.frames ? <> / <b>{v.frames}</b></> : null}</span>
      <span className="stat">Duration <b>{clock(dur, true)}</b></span>
      {v && <span className="stat"><b>{Number(v.fps.toFixed(3))}</b> fps{v.vfr ? ' · VFR' : ''}</span>}
    </div>
  );
}

function CropBox({ p, src, sc, id }: { p: Record<string, number>; src: { w: number; h: number }; sc: number; id: string }) {
  const upd = (n: Partial<Record<'x' | 'y' | 'w' | 'h', number>>) => mutate((s) => { const f = s.filters.find((x) => x.id === id); if (f) Object.assign(f.p, n); });
  const start = (e: React.PointerEvent, mode: string) => {
    const o = { ...p }; const x0 = e.clientX, y0 = e.clientY;
    dragStart(e, (x, y) => {
      const dx = (x - x0) / sc, dy = (y - y0) / sc; let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
      if (mode === 'move') { nx = clamp(o.x + dx, 0, src.w - o.w); ny = clamp(o.y + dy, 0, src.h - o.h); }
      else {
        if (mode.includes('w')) { nx = clamp(o.x + dx, 0, o.x + o.w - 16); nw = o.w + (o.x - nx); }
        if (mode.includes('e')) nw = clamp(o.w + dx, 16, src.w - o.x);
        if (mode.includes('n')) { ny = clamp(o.y + dy, 0, o.y + o.h - 16); nh = o.h + (o.y - ny); }
        if (mode.includes('s')) nh = clamp(o.h + dy, 16, src.h - o.y);
      }
      upd({ x: Math.round(nx), y: Math.round(ny), w: even(nw), h: even(nh) });
    });
  };
  const w = Math.min(p.w, src.w), h = Math.min(p.h, src.h);
  return (
    <div className="crop" style={{ left: p.x * sc, top: p.y * sc, width: w * sc, height: h * sc }} onPointerDown={(e) => start(e, 'move')}>
      {(['nw', 'ne', 'sw', 'se'] as const).map((c) => <i key={c} style={{ left: c[1] === 'w' ? 0 : '100%', top: c[0] === 'n' ? 0 : '100%', cursor: `${c}-resize` }} onPointerDown={(e) => start(e, c)} />)}
      <span className="size num">{w}×{h} @ {p.x},{p.y}</span>
    </div>
  );
}

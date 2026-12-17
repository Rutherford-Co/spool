import { useState } from 'react';
import { PRESET_CATEGORIES, bitrate, bytes, clock } from '../engine';
import { allPresets, applyPreset, browseMedia, clearFinished, deleteCustom, enqueue, exportAll, jobSignal, removeJob, removeMedia, saveCustom, set, setConcurrency, startQueue, useStore } from './store';
import { Group, Icon, Ring, Segmented } from './controls';
import { jobSummary } from './Dock';

export function Sidebar() {
  const medias = useStore((s) => s.medias); const sel = useStore((s) => s.sel); const jobs = useStore((s) => s.jobs); const conc = useStore((s) => s.concurrency);
  const custom = useStore((s) => s.custom); const [open, setOpen] = useState<Record<string, boolean>>({ 'Web / Social': true }); const [naming, setNaming] = useState<string | null>(null);
  const presets = allPresets({ custom } as never); const queued = jobs.filter((j) => j.status === 'queued').length; const busy = jobs.some((j) => j.status === 'running' || j.status === 'paused');
  return (
    <div className="scroll">
      <Group title="Media" extra={<button className="btn sm icon ghost" title="Add media (⌘O)" onClick={browseMedia}><Icon n="plus" /></button>}>
        {!medias.length && <div className="empty">Drop video or audio files anywhere in the window.</div>}
        {medias.map((m) => {
          const v = m.info?.streams.find((x) => x.type === 'video' && !x.attachedPic); const a = m.info?.streams.find((x) => x.type === 'audio');
          return (
            <div key={m.id} className={`item${m.id === sel ? ' sel' : ''}`} onClick={() => set({ sel: m.id })} title={m.path}>
              <div className="thumb" style={m.thumb ? { backgroundImage: `url(${m.thumb})` } : undefined}>{!m.thumb && <Icon n={v ? 'video' : 'audio'} />}</div>
              <div className="meta">
                <div className="name">{m.name}</div>
                <div className="sub num">{m.status === 'probing' ? 'Analyzing…' : m.status === 'error' ? m.error : [v ? `${v.width}×${v.height}` : a ? bitrate(a.bitrate || m.info!.bitrate) : '', (v ?? a)?.codec.toUpperCase(), clock(m.info!.duration), bytes(m.info!.size)].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="acts">
                <button className="btn sm icon ghost" title="Add to queue" onClick={(e) => { e.stopPropagation(); enqueue([m.id]); }}><Icon n="queue" /></button>
                <button className="btn sm icon ghost danger" title="Remove" onClick={(e) => { e.stopPropagation(); removeMedia(m.id); }}><Icon n="x" /></button>
              </div>
            </div>
          );
        })}
      </Group>
      <Group title={`Queue${jobs.length ? ` · ${jobs.length}` : ''}`} extra={<>
        {jobs.some((j) => ['done', 'error', 'canceled'].includes(j.status)) && <button className="btn sm ghost" onClick={clearFinished}>Clear</button>}
        <button className="btn sm icon ghost" title="Start queue (⌘↩)" disabled={!queued} onClick={startQueue}><Icon n="play" /></button>
      </>}>
        {!jobs.length && <div className="empty">Jobs you export or queue appear here with live progress.</div>}
        {jobs.map((j) => (
          <div key={j.id} className="item" onClick={() => set({ consoleOpen: true, consoleJob: j.id })} title="Show in console">
            <Ring pct={j.pct} status={j.status} />
            <div className="meta"><div className="name">{j.name}</div><div className="sub num" style={j.status === 'error' ? { color: '#FF8A82' } : j.status === 'done' ? { color: 'var(--t2)' } : undefined}>{jobSummary(j)}</div></div>
            <div className="acts">
              {(j.status === 'running' || j.status === 'paused') && <button className="btn sm icon ghost" title={j.status === 'paused' ? 'Resume' : 'Pause'} onClick={(e) => { e.stopPropagation(); jobSignal(j.id, j.status === 'paused' ? 'resume' : 'pause'); }}><Icon n={j.status === 'paused' ? 'play' : 'pause'} /></button>}
              {['running', 'paused', 'queued'].includes(j.status)
                ? <button className="btn sm icon ghost danger" title="Cancel" onClick={(e) => { e.stopPropagation(); jobSignal(j.id, 'cancel'); }}><Icon n="stop" /></button>
                : <button className="btn sm icon ghost" title="Remove" onClick={(e) => { e.stopPropagation(); removeJob(j.id); }}><Icon n="x" /></button>}
            </div>
          </div>
        ))}
        <div className="row" style={{ gridTemplateColumns: '64px 1fr', marginTop: 6 }}><label>Parallel</label><div className="ctl"><Segmented full value={String(conc)} options={[['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']]} onChange={(v) => setConcurrency(Number(v))} /></div></div>
        {medias.length > 1 && <div style={{ padding: '6px 12px 0' }}><button className="btn sm" style={{ width: '100%', justifyContent: 'center' }} disabled={busy} onClick={exportAll}>Export All {medias.length} Items</button></div>}
      </Group>
      <Group title="Presets" extra={<button className="btn sm icon ghost" title="Save current settings as a preset" onClick={() => setNaming('')}><Icon n="save" /></button>}>
        {naming !== null && <div style={{ padding: '2px 12px 8px', display: 'flex', gap: 6 }}>
          <input className="field" autoFocus placeholder="Preset name" value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && naming.trim()) { saveCustom(naming); setNaming(null); setOpen({ ...open, Custom: true }); } if (e.key === 'Escape') setNaming(null); }} />
          <button className="btn sm primary" disabled={!naming.trim()} onClick={() => { saveCustom(naming); setNaming(null); setOpen({ ...open, Custom: true }); }}>Save</button>
        </div>}
        {PRESET_CATEGORIES.map((cat) => {
          const list = presets.filter((p) => p.category === cat); if (!list.length && cat !== 'Custom') return null;
          return (
            <div key={cat}>
              <div className="cat" onClick={() => setOpen({ ...open, [cat]: !open[cat] })}><Icon n="chev" style={{ width: 10, height: 10, transform: open[cat] ? 'rotate(90deg)' : undefined, color: 'var(--t3)' }} />{cat}<span style={{ marginLeft: 'auto', color: 'var(--t4)' }} className="num">{list.length}</span></div>
              {open[cat] && (list.length ? list.map((p) => (
                <div key={p.id} className="preset" onClick={(e) => applyPreset(p, e.altKey)} title="Click to apply · ⌥-click to apply to every item in the bin" style={{ display: 'flex', alignItems: 'center' }}>
                  <div style={{ flex: 1, minWidth: 0 }}><div className="name">{p.name}</div><div className="sub">{p.desc}</div></div>
                  {cat === 'Custom' && <button className="btn sm icon ghost danger" onClick={(e) => { e.stopPropagation(); deleteCustom(p.id); }}><Icon n="trash" /></button>}
                </div>
              )) : <div className="empty" style={{ padding: '6px 16px 10px' }}>Save the inspector's current settings with the disk button above.</div>)}
            </div>
          );
        })}
      </Group>
    </div>
  );
}

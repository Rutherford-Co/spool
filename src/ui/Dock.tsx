import { useEffect, useMemo, useRef, useState } from 'react';
import { bytes, clock, highlight, type Plan, type Tok } from '../engine';
import { api, applyManual, commandText, copyCommand, exportScript, jobSignal, revertManual, set, useStore, type Job, type MediaItem } from './store';
import { Badge, Icon, Select } from './controls';

export function CommandDock({ media, plan, steps, synced }: { media: MediaItem | null; plan: Plan | null; steps: string[][]; synced: boolean }) {
  const [edit, setEdit] = useState<string | null>(null); const [tip, setTip] = useState<{ t: Tok; x: number; y: number; flag: string } | null>(null);
  const consoleOpen = useStore((s) => s.consoleOpen);
  const lines = useMemo(() => steps.map((a) => highlight('ffmpeg', a)), [steps]);
  useEffect(() => setEdit(null), [media?.id]);
  const warnings = plan?.warnings ?? []; const errors = warnings.filter((w) => w.level === 'error').length;
  const apply = () => { if (edit !== null) { applyManual(edit.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean)); setEdit(null); } };
  return (
    <div className="dock">
      <div className="dockbar">
        <span className="ttl">Command</span>
        {plan && plan.steps.length > 1 && <Badge>{plan.steps.length} steps</Badge>}
        {media && (synced ? <Badge tone="green">In sync with inspector</Badge> : <><Badge tone="amber">Manual override</Badge><button className="btn sm ghost" onClick={revertManual}><Icon n="reset" />Revert to inspector</button></>)}
        {errors > 0 && <Badge tone="red">{errors} {errors === 1 ? 'error' : 'errors'}</Badge>}
        <span style={{ flex: 1 }} />
        {edit === null
          ? <button className="btn sm" disabled={!steps.length} onClick={() => setEdit(commandText(steps))} title="Edit the command by hand; recognised options flow back into the inspector">Edit</button>
          : <><button className="btn sm primary" onClick={apply}>Apply ⌘↩</button><button className="btn sm ghost" onClick={() => setEdit(null)}>Cancel</button></>}
        <button className="btn sm" disabled={!steps.length} onClick={() => copyCommand(steps)}><Icon n="copy" />Copy</button>
        <button className="btn sm" disabled={!plan || !steps.length} onClick={() => plan && media && exportScript(plan, steps, media.name)}><Icon n="script" />Export .sh</button>
        <button className={`btn sm${consoleOpen ? ' on' : ''}`} onClick={() => set({ consoleOpen: !consoleOpen })}><Icon n="terminal" />Console</button>
      </div>
      {warnings.length > 0 && <div className="warns">{warnings.map((w) => <div key={w.code} className={`warnrow ${w.level}`}><span className="dot" />{w.message}</div>)}</div>}
      {edit !== null
        ? <textarea className="code" autoFocus spellCheck={false} value={edit} onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) apply(); if (e.key === 'Escape') setEdit(null); }} />
        : <div className="code" onMouseLeave={() => setTip(null)}>
          {!steps.length && <span style={{ color: 'var(--t3)' }}>{plan?.warnings[0]?.message ?? 'Add media to build a command.'}</span>}
          {lines.map((step, si) => (
            <div key={si} style={{ marginBottom: 10 }}>
              {plan && plan.steps.length > 1 && <span className="ln" style={{ color: 'var(--t3)' }}># {plan.steps[si]?.label}</span>}
              {step.map((ln, li) => (
                <span key={li} className={`ln${li ? ' ind' : ''}`}>
                  {ln.map((t, ti) => <span key={ti}>{ti > 0 && ' '}<span className={`tok ${t.kind}`} onMouseEnter={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ t, x: r.left, y: r.top, flag: ln[0].text }); }}>{t.text}</span></span>)}
                  {li < step.length - 1 && <span className="bs"> \</span>}
                </span>
              ))}
            </div>
          ))}
        </div>}
      {tip && <div className="tip" style={{ left: Math.min(tip.x, window.innerWidth - 360), bottom: window.innerHeight - tip.y + 6 }}><b>{tip.flag}</b>{tip.t.tip}</div>}
    </div>
  );
}

const ratio = (j: Job) => (j.inSize > 0 && j.outSize > 0 ? `${j.outSize <= j.inSize ? '−' : '+'}${Math.abs((1 - j.outSize / j.inSize) * 100).toFixed(1)}%` : '');
export const jobSummary = (j: Job): string => {
  if (j.status === 'done') return j.inSize && j.outSize ? `${bytes(j.inSize)} → ${bytes(j.outSize)}, ${ratio(j)}` : j.outSize ? bytes(j.outSize) : 'Done';
  if (j.status === 'error') return j.error ?? 'Failed';
  if (j.status === 'canceled') return 'Canceled';
  if (j.status === 'queued') return `Queued · ${j.label}`;
  return `${j.status === 'paused' ? 'Paused · ' : ''}${Math.round(j.pct * 100)}%${j.speed ? ` · ${j.speed.toFixed(1)}×` : ''}${j.eta > 0 ? ` · ${clock(j.eta)} left` : ''}`;
};
const classify = (l: string) => (l.startsWith('$ ') ? 'cmd' : /\b(error|invalid|failed|no such file|unable to|cannot|not found|unrecognized|conversion failed)\b/i.test(l) ? 'err' : /\b(warning|deprecated)\b/i.test(l) ? 'wrn' : '');

export function Console() {
  const jobs = useStore((s) => s.jobs); const sel = useStore((s) => s.consoleJob); const ref = useRef<HTMLDivElement>(null);
  const job = jobs.find((j) => j.id === sel) ?? jobs[jobs.length - 1] ?? null;
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [job?.log.length, job?.id]);
  const active = job && (job.status === 'running' || job.status === 'paused');
  const elapsed = job?.started ? ((job.ended || Date.now()) - job.started) / 1000 : 0;
  return (
    <div className="console">
      <div className="dockbar">
        <span className="ttl">Console</span>
        {jobs.length > 0 && <div style={{ width: 260 }}><Select value={job?.id ?? ''} options={jobs.map((j, i) => [j.id, `${i + 1}. ${j.name} — ${j.status}`] as [string, string])} onChange={(id) => set({ consoleJob: id })} /></div>}
        <span style={{ flex: 1 }} />
        {job && active && <button className="btn sm" onClick={() => jobSignal(job.id, job.status === 'paused' ? 'resume' : 'pause')}><Icon n={job.status === 'paused' ? 'play' : 'pause'} />{job.status === 'paused' ? 'Resume' : 'Pause'}</button>}
        {job && (active || job.status === 'queued') && <button className="btn sm danger" onClick={() => jobSignal(job.id, 'cancel')}><Icon n="stop" />Cancel</button>}
        {job && <button className="btn sm" onClick={() => copyCommand(job.steps)}><Icon n="copy" />Copy Command</button>}
        {job && <button className="btn sm" onClick={() => exportScript(job.plan, job.steps, job.name)}><Icon n="script" />Export .sh</button>}
        {job?.status === 'done' && job.plan.outputs[0] && <button className="btn sm" onClick={() => api().reveal(job.plan.outputs[0].replace(/%0?\d*d/, '001').replace('%v', '0'))}><Icon n="reveal" />Reveal</button>}
        <button className="btn sm icon ghost" onClick={() => set({ consoleOpen: false })}><Icon n="x" /></button>
      </div>
      {job ? <>
        <div className="bar"><i style={{ width: `${job.pct * 100}%`, background: job.status === 'error' ? 'var(--red)' : job.status === 'done' ? 'var(--green)' : undefined }} /></div>
        <div className="summary num">
          <div><small>Status</small><span className="big">{job.status === 'running' ? `${(job.pct * 100).toFixed(1)}%` : job.status[0].toUpperCase() + job.status.slice(1)}</span></div>
          {job.plan.steps.length > 1 && <div><small>Step</small><span className="big">{Math.min(job.step + 1, job.plan.steps.length)} / {job.plan.steps.length}</span></div>}
          <div><small>Speed</small><span className="big">{job.speed ? `${job.speed.toFixed(2)}×` : '—'}</span></div>
          <div><small>Encode FPS</small><span className="big">{job.fps ? job.fps.toFixed(1) : '—'}</span></div>
          <div><small>Frame</small><span className="big">{job.frame || '—'}</span></div>
          <div><small>Timecode</small><span className="big">{clock(job.outTime, true)}</span></div>
          <div><small>Output Size</small><span className="big">{bytes(job.outSize || job.size)}</span></div>
          <div><small>{active ? 'ETA' : 'Elapsed'}</small><span className="big">{active ? (job.eta > 0 ? clock(job.eta) : '—') : clock(elapsed)}</span></div>
          {job.status === 'done' && job.inSize > 0 && job.outSize > 0 && <div><small>Before → After</small><span className="big">{bytes(job.inSize)} → {bytes(job.outSize)}, <span style={{ color: job.outSize <= job.inSize ? 'var(--green)' : 'var(--orange)' }}>{ratio(job)}</span></span></div>}
        </div>
        <div className="log" ref={ref}>{job.log.split('\n').slice(-1500).map((l, i) => <div key={i} className={classify(l)}>{l || ' '}</div>)}</div>
      </> : <div className="empty">No jobs yet. Press <span className="kbd">⌘E</span> to export the selected item.</div>}
    </div>
  );
}

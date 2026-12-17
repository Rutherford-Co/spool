import { useMemo, useSyncExternalStore } from 'react';
import {
  PRESETS, ProgressParser, applyCommand, basename, buildPlan, defaultSettings, fitCodecs, formatCommand, join, normalizeProbe, oneLine,
  outDuration, parseCaps, planToScript, sameArgs, sec, tracksFor, uid, newFilter,
  type Caps, type Ctx, type FilterType, type MediaInfo, type Plan, type Preset, type Settings,
} from '../engine';
import type { SpoolApi } from '../../electron/preload';

declare global { interface Window { spool: SpoolApi } }
export const api = () => window.spool;

export interface Sys { ffmpeg: string; ffprobe: string; version: string; tmpDir: string; platform: string; nullDevice: string; fontFile: string; home: string; appVersion: string }
export interface MediaItem {
  id: string; path: string; name: string; info: MediaInfo | null; status: 'probing' | 'ready' | 'error'; error?: string;
  settings: Settings; thumb?: string; wave?: string; proxy?: string; proxyState: 'none' | 'building' | 'ready' | 'failed'; proxyPct: number;
  /** Hand-edited argument lists, one per plan step. Runs verbatim while set. */
  manual: string[][] | null;
}
export type JobStatus = 'queued' | 'running' | 'paused' | 'done' | 'error' | 'canceled';
export interface Job {
  id: string; mediaId: string; name: string; label: string; input: string; inSize: number; plan: Plan; steps: string[][];
  status: JobStatus; step: number; pct: number; fps: number; speed: number; frame: number; outTime: number; size: number; eta: number;
  log: string; outSize: number; started: number; ended: number; error?: string;
}
export interface CustomPreset { id: string; name: string; settings: Partial<Settings> }
export interface State {
  sys: Sys | null; caps: Caps | null; medias: MediaItem[]; sel: string | null; jobs: Job[]; concurrency: number;
  tab: number; consoleOpen: boolean; consoleJob: string | null; palette: boolean;
  view: 'source' | 'split' | 'output'; guides: string; wipe: number; selFilter: string | null;
  custom: CustomPreset[]; toast: { text: string; kind: 'ok' | 'err' } | null; leftW: number; rightW: number;
}

const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

let state: State = {
  sys: null, caps: null, medias: [], sel: null, jobs: [], concurrency: load('spool.concurrency', 1),
  tab: 0, consoleOpen: false, consoleJob: null, palette: false, view: 'split', guides: 'none', wipe: 0.5, selFilter: null,
  custom: load('spool.presets', []), toast: null, leftW: load('spool.leftW', 280), rightW: load('spool.rightW', 340),
};
const subs = new Set<() => void>();
export const get = () => state;
export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useStore<T>(sel: (s: State) => T): T { return useSyncExternalStore(subscribe, () => sel(state)); }

// ---- playback lives in its own store so 60 fps time updates only touch the viewer and timeline
export interface Playback { t: number; playing: boolean; rate: number }
let pb: Playback = { t: 0, playing: false, rate: 1 };
const pbSubs = new Set<() => void>();
export const getPb = () => pb;
export function setPb(p: Partial<Playback>) { pb = { ...pb, ...p }; pbSubs.forEach((f) => f()); }
export function usePb<T>(sel: (p: Playback) => T): T { return useSyncExternalStore((f) => { pbSubs.add(f); return () => { pbSubs.delete(f); }; }, () => sel(pb)); }
/** Imperative transport, registered by the viewer. */
export const transport: { seek: (t: number) => void; toggle: () => void; shuttle: (dir: -1 | 0 | 1) => void; step: (frames: number) => void } = {
  seek: (t) => setPb({ t }), toggle: () => undefined, shuttle: () => undefined, step: () => undefined,
};

// ---- selectors
export const current = (s: State = state) => s.medias.find((m) => m.id === s.sel) ?? null;
export const useCurrent = () => useStore((s) => current(s));
export function ctxFor(m: MediaItem, jobId = 'preview'): Ctx {
  const s = state; const others: Record<string, MediaInfo> = {};
  for (const x of s.medias) if (x.info) others[x.path] = x.info;
  return { input: m.path, media: m.info, others, ffmpeg: s.sys?.ffmpeg || 'ffmpeg', tmpDir: s.sys?.tmpDir, nullDevice: s.sys?.nullDevice, fontFile: s.sys?.fontFile || undefined, caps: s.caps, jobId };
}
export function usePlan(): { media: MediaItem | null; plan: Plan | null; steps: string[][]; synced: boolean } {
  const media = useCurrent(); const caps = useStore((s) => s.caps); const sys = useStore((s) => s.sys); const n = useStore((s) => s.medias.length);
  return useMemo(() => {
    if (!media) return { media, plan: null, steps: [], synced: true };
    const plan = buildPlan(media.settings, ctxFor(media, media.id));
    const gen = plan.steps.map((x) => x.args);
    const steps = media.manual && media.manual.length === gen.length ? media.manual : gen;
    return { media, plan, steps, synced: !media.manual || steps.every((a, i) => sameArgs(a, gen[i])) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, caps, sys, n]);
}
export const fpsOf = (m: MediaItem | null) => m?.info?.streams.find((x) => x.type === 'video' && !x.attachedPic)?.fps || 30;
export const durOf = (m: MediaItem | null) => m?.info?.duration ?? 0;

// ---- mutations
const patchMedia = (id: string, fn: (m: MediaItem) => MediaItem) => set((s) => ({ medias: s.medias.map((m) => (m.id === id ? fn(m) : m)) }));
export function mutate(fn: (s: Settings, m: MediaItem) => void, id = state.sel) {
  if (!id) return;
  patchMedia(id, (m) => { const settings = structuredClone(m.settings); fn(settings, m); return { ...m, settings, manual: null }; });
}
export function toast(text: string, kind: 'ok' | 'err' = 'ok') {
  const t = { text, kind }; set({ toast: t });
  setTimeout(() => { if (state.toast === t) set({ toast: null }); }, 3200);
}
export const mediaUrl = (path: string) => `media://f/${encodeURIComponent(path)}`;

export async function boot() {
  const a = api(); const info = await a.init();
  set({ sys: info, caps: info.ffmpeg ? parseCaps(info.encoders, info.filters, info.version) : null });
  if (info.ui && typeof info.ui === 'object') set(info.ui as Partial<State>);
  a.onProgress(onProgress); a.onLog(onLog); a.onOpenFiles((files: string[]) => addFiles(files));
  if (info.files?.length) await addFiles(info.files);
  return (info.actions ?? []) as string[];
}
export async function pickBinary(which: 'ffmpeg' | 'ffprobe') {
  const [p] = await api().openFiles({ title: `Locate ${which}` }); if (!p) return;
  const sys = state.sys!; const info = await api().setBinaries(which === 'ffmpeg' ? p : sys.ffmpeg, which === 'ffprobe' ? p : sys.ffprobe);
  set({ sys: info, caps: info.ffmpeg ? parseCaps(info.encoders, info.filters, info.version) : null });
}

export async function addFiles(paths: string[]) {
  const fresh = paths.filter((p) => !state.medias.some((m) => m.path === p));
  const items: MediaItem[] = fresh.map((p) => ({ id: uid('m'), path: p, name: basename(p), info: null, status: 'probing', settings: defaultSettings(), proxyState: 'none', proxyPct: 0, manual: null }));
  if (!items.length) { const hit = state.medias.find((m) => m.path === paths[0]); if (hit) set({ sel: hit.id }); return; }
  const tmpl = current()?.settings;
  set((s) => ({ medias: [...s.medias, ...items], sel: s.sel ?? items[0].id }));
  await Promise.all(items.map(async (it) => {
    const r = await api().probe(it.path);
    if (r.error || !r.raw) { patchMedia(it.id, (m) => ({ ...m, status: 'error', error: r.error || 'Could not read file' })); return; }
    const info = normalizeProbe(r.raw, it.path, r.size);
    const settings = tmpl ? { ...structuredClone(tmpl), markers: [], externals: [], output: { ...tmpl.output, name: '' }, concat: { ...tmpl.concat, inputs: [] } } : defaultSettings();
    settings.tracks = tracksFor(info); settings.trim = { ...settings.trim, enabled: false, in: 0, out: info.duration };
    const hasVideo = info.streams.some((x) => x.type === 'video' && !x.attachedPic);
    if (!tmpl && !hasVideo) { settings.container = 'm4a'; fitCodecs(settings); }
    for (const c of info.chapters) settings.markers.push({ id: uid('k'), time: c.start, kind: 'chapter', title: c.title });
    patchMedia(it.id, (m) => ({ ...m, info, status: 'ready', settings }));
    const ff = ['-hide_banner', '-loglevel', 'error'];
    if (hasVideo) api().capture(`thumb:${it.id}`, [...ff, '-ss', sec(Math.min(info.duration * 0.1, 10)), '-i', it.path, '-frames:v', '1', '-vf', 'scale=-2:96', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '5', 'pipe:1'])
      .then((t) => { if (t.data) patchMedia(it.id, (m) => ({ ...m, thumb: `data:image/jpeg;base64,${t.data}` })); });
    if (info.streams.some((x) => x.type === 'audio')) api().capture(`wave:${it.id}`, [...ff, '-i', it.path, '-filter_complex', '[0:a:0]aformat=channel_layouts=mono,showwavespic=s=3000x120:colors=0x9A9AA5[w]', '-map', '[w]', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      .then((w) => { if (w.data) patchMedia(it.id, (m) => ({ ...m, wave: `data:image/png;base64,${w.data}` })); });
  }));
}
export function removeMedia(id: string) {
  set((s) => { const medias = s.medias.filter((m) => m.id !== id); return { medias, sel: s.sel === id ? medias[0]?.id ?? null : s.sel }; });
}
export async function browseMedia() {
  const files = await api().openFiles({ title: 'Add Media', multi: true }); if (files.length) addFiles(files);
}
/** Chromium could not decode the source: transcode a light H.264 proxy for the viewer only. */
export async function buildProxy(m: MediaItem) {
  if (m.proxyState !== 'none' || !state.sys?.ffmpeg) return;
  const out = join(state.sys.tmpDir, `proxy-${m.id}.mp4`);
  patchMedia(m.id, (x) => ({ ...x, proxyState: 'building', proxyPct: 0 }));
  const r = await api().run({ id: `proxy:${m.id}`, args: ['-hide_banner', '-y', '-i', m.path, '-map', '0:v:0?', '-map', '0:a:0?', '-vf', "scale=-2:'min(720,ih)',format=yuv420p", '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-g', '15', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', out] });
  patchMedia(m.id, (x) => (r.code === 0 ? { ...x, proxyState: 'ready', proxy: out } : { ...x, proxyState: 'failed' }));
}

// ---- presets & filters
export function applyPreset(p: Preset, all = false) {
  const ids = all ? state.medias.map((m) => m.id) : state.sel ? [state.sel] : [];
  ids.forEach((id) => mutate((s, m) => { p.apply(s, m.info); if (s.video.codec === 'copy') s.trim.mode = 'keyframe'; fitCodecs(s); }, id));
  if (ids.length) toast(`${p.name} applied${all && ids.length > 1 ? ` to ${ids.length} items` : ''}`);
}
const PRESET_KEYS: (keyof Settings)[] = ['tool', 'container', 'video', 'audio', 'speed', 'reverse', 'interpolate', 'filters', 'meta', 'gif', 'webp', 'frame', 'sequence', 'contact', 'stream', 'split', 'extraArgs'];
export function saveCustom(name: string) {
  const m = current(); if (!m || !name.trim()) return;
  const settings: Partial<Settings> = {}; for (const k of PRESET_KEYS) (settings as any)[k] = structuredClone(m.settings[k]);
  const custom = [...state.custom, { id: uid('p'), name: name.trim(), settings }]; set({ custom }); save('spool.presets', custom); toast(`Saved preset “${name.trim()}”`);
}
export function deleteCustom(id: string) { const custom = state.custom.filter((c) => c.id !== id); set({ custom }); save('spool.presets', custom); }
export const customAsPreset = (c: CustomPreset): Preset => ({ id: c.id, name: c.name, category: 'Custom', desc: 'Saved from the inspector', apply: (s) => { Object.assign(s, structuredClone(c.settings)); s.filters.forEach((f) => { f.id = uid('f'); }); } });
export const allPresets = (s: State = state) => [...PRESETS, ...s.custom.map(customAsPreset)];
export function addFilter(type: FilterType) {
  let id = '';
  mutate((s, m) => {
    const v = m.info?.streams.find((x) => x.type === 'video' && !x.attachedPic); const over: Record<string, unknown> = {};
    if (type === 'crop' && v) Object.assign(over, { w: Math.round(v.width * 0.8 / 2) * 2, h: Math.round(v.height * 0.8 / 2) * 2, x: Math.round(v.width * 0.1), y: Math.round(v.height * 0.1) });
    const f = newFilter(type, over); id = f.id; s.filters.push(f);
  });
  set({ selFilter: id, tab: 3 });
}

// ---- command dock
export function applyManual(texts: string[]) {
  const m = current(); if (!m) return;
  const next = structuredClone(m.settings); const edited = texts.map((t, i) => applyCommand(t, i === texts.length - 1 ? next : structuredClone(next)));
  const gen = buildPlan(next, ctxFor({ ...m, settings: next }, m.id)).steps.map((s) => s.args);
  const synced = gen.length === edited.length && edited.every((a, i) => sameArgs(a, gen[i]));
  patchMedia(m.id, (x) => ({ ...x, settings: next, manual: synced ? null : edited }));
  toast(synced ? 'Command applied to the inspector' : 'Manual override: this job runs exactly as typed');
}
export const revertManual = () => { const m = current(); if (m) patchMedia(m.id, (x) => ({ ...x, manual: null })); };
export function commandText(steps: string[][], multiline = true): string {
  const bin = state.sys?.ffmpeg ? 'ffmpeg' : 'ffmpeg';
  return steps.map((a) => (multiline ? formatCommand(bin, a) : oneLine(bin, a))).join(multiline ? '\n\n' : ' && ');
}
export async function copyCommand(steps: string[][]) { await api().copy(commandText(steps, false)); toast('Command copied'); }
export async function exportScript(plan: Plan, steps: string[][], name: string) {
  const path = await api().saveFile({ defaultPath: `${name.replace(/\.[^.]+$/, '')}.sh`, filters: [{ name: 'Shell Script', extensions: ['sh'] }] }); if (!path) return;
  await api().writeText(path, planToScript({ ...plan, steps: plan.steps.map((s, i) => ({ ...s, args: steps[i] ?? s.args })) }), true); toast('Shell script exported');
}

// ---- queue
const parsers = new Map<string, ProgressParser>();
const patchJob = (id: string, fn: (j: Job) => Job) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? fn(j) : j)) }));
export function enqueue(ids?: string[], items?: MediaItem[]): string[] {
  const list = items ?? (ids ?? (state.sel ? [state.sel] : [])).map((id) => state.medias.find((m) => m.id === id)).filter((m): m is MediaItem => !!m && m.status === 'ready');
  const added: Job[] = [];
  for (const m of list) {
    const id = uid('j'); const plan = buildPlan(m.settings, ctxFor(m, id));
    const errors = plan.warnings.filter((w) => w.level === 'error');
    if (errors.length && !m.manual) { toast(`${m.name}: ${errors[0].message}`, 'err'); continue; }
    if (!plan.steps.length) continue;
    const steps = m.manual && m.manual.length === plan.steps.length ? m.manual : plan.steps.map((s) => s.args);
    added.push({ id, mediaId: m.id, name: m.name, label: plan.steps.length > 1 ? `${plan.steps.length} steps` : plan.steps[0].label, input: m.path, inSize: m.info?.size ?? 0, plan, steps,
      status: 'queued', step: 0, pct: 0, fps: 0, speed: 0, frame: 0, outTime: 0, size: 0, eta: 0, log: '', outSize: 0, started: 0, ended: 0 });
  }
  if (added.length) set((s) => ({ jobs: [...s.jobs, ...added] }));
  return added.map((j) => j.id);
}
export function startQueue() {
  const active = state.jobs.filter((j) => j.status === 'running' || j.status === 'paused').length;
  const next = state.jobs.filter((j) => j.status === 'queued').slice(0, Math.max(0, state.concurrency - active));
  next.forEach(runJob);
}
export function exportNow() { const ids = enqueue(); if (ids.length) { set({ consoleJob: ids[0] }); startQueue(); } }
/** Runs a one-off variation of the current settings (snapshot, quick extract) without changing the inspector. */
export function runVariant(fn: (s: Settings) => void) {
  const m = current(); if (!m || m.status !== 'ready') return;
  const settings = structuredClone(m.settings); fn(settings);
  if (enqueue(undefined, [{ ...m, settings, manual: null }]).length) startQueue();
}
export function exportAll() { enqueue(state.medias.map((m) => m.id)); startQueue(); }
async function runJob(job: Job) {
  patchJob(job.id, (j) => ({ ...j, status: 'running', started: Date.now(), log: '' }));
  let failed: string | undefined; let canceled = false;
  for (let i = 0; i < job.plan.steps.length; i++) {
    const st = job.plan.steps[i]; parsers.set(job.id, new ProgressParser());
    patchJob(job.id, (j) => ({ ...j, step: i, log: `${j.log}\n$ ${oneLine('ffmpeg', job.steps[i])}\n` }));
    const r = await api().run({ id: job.id, args: job.steps[i], files: st.files, mkdirs: st.mkdirs, cwd: st.cwd });
    if (r.canceled) { canceled = true; break; }
    if (r.code !== 0) { failed = r.error || lastError(get().jobs.find((j) => j.id === job.id)?.log ?? '') || `ffmpeg exited with code ${r.code}`; break; }
  }
  parsers.delete(job.id);
  const sizes = failed || canceled ? [] : await api().stat(job.plan.outputs.map((o) => (/%0?\d*d/.test(o) ? o.replace(/[\\/][^\\/]*$/, '') : o)));
  const outSize = sizes.filter((n: number) => n > 0).reduce((a: number, b: number) => a + b, 0);
  patchJob(job.id, (j) => ({ ...j, status: canceled ? 'canceled' : failed ? 'error' : 'done', error: failed, ended: Date.now(), pct: failed || canceled ? j.pct : 1, outSize, eta: 0 }));
  if (failed) { set({ consoleOpen: true, consoleJob: job.id }); toast(`${job.name} failed`, 'err'); } else if (!canceled) toast(`${job.name} finished`);
  startQueue();
}
const lastError = (log: string) => log.split(/\r?\n/).reverse().find((l) => /error|invalid|no such|not found|unable|failed|cannot/i.test(l))?.trim();
function onProgress(id: string, chunk: string) {
  if (id.startsWith('proxy:')) {
    const mid = id.slice(6); const m = state.medias.find((x) => x.id === mid); const t = /out_time_us=(\d+)/.exec(chunk);
    if (m && t && m.info?.duration) patchMedia(mid, (x) => ({ ...x, proxyPct: Math.min(1, Number(t[1]) / 1e6 / m.info!.duration) }));
    return;
  }
  const parser = parsers.get(id); if (!parser) return;
  const all = parser.push(chunk); const p = all[all.length - 1]; if (!p) return;
  patchJob(id, (j) => {
    const n = j.plan.steps.length; const d = j.plan.steps[j.step]?.duration ?? 0;
    const frac = p.done ? 1 : d > 0 ? Math.min(0.999, p.outTime / d) : 0;
    const remaining = d > 0 && p.speed > 0 ? Math.max(0, d - p.outTime) / p.speed + j.plan.steps.slice(j.step + 1).reduce((a, s) => a + (s.duration ?? 0), 0) / p.speed : 0;
    return { ...j, pct: (j.step + frac) / n, fps: p.fps, speed: p.speed, frame: p.frame, outTime: p.outTime, size: p.size || j.size, eta: remaining };
  });
}
function onLog(id: string, text: string) {
  if (id.startsWith('proxy:')) return;
  patchJob(id, (j) => ({ ...j, log: (j.log + text.replace(/\r/g, '\n')).slice(-400000) }));
}
export async function jobSignal(id: string, action: 'pause' | 'resume' | 'cancel') {
  const j = state.jobs.find((x) => x.id === id); if (!j) return;
  if (action === 'cancel' && j.status === 'queued') { patchJob(id, (x) => ({ ...x, status: 'canceled' })); return; }
  if (action === 'pause' && j.status === 'running') { await api().pause(id); patchJob(id, (x) => ({ ...x, status: 'paused' })); }
  if (action === 'resume' && j.status === 'paused') { await api().resume(id); patchJob(id, (x) => ({ ...x, status: 'running' })); }
  if (action === 'cancel' && (j.status === 'running' || j.status === 'paused')) await api().cancel(id);
}
export const clearFinished = () => set((s) => ({ jobs: s.jobs.filter((j) => j.status === 'queued' || j.status === 'running' || j.status === 'paused') }));
export const removeJob = (id: string) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));
export const setConcurrency = (n: number) => { set({ concurrency: n }); save('spool.concurrency', n); startQueue(); };
export const persistLayout = () => { save('spool.leftW', state.leftW); save('spool.rightW', state.rightW); };
export { outDuration };

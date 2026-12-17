import { useState, type ReactNode } from 'react';
import {
  ACODEC_LABEL, CONTAINERS, CRF_RANGE, FILTERS, LOSSY_AUDIO, PIX_FMTS, PRORES_PROFILES, TOOL_LABEL, TUNES, VCODEC_LABEL, X_PRESETS,
  bitrate, bytes, clock, filterDef, fitCodecs, isProRes, isVT, sizeBudget, supports2Pass, timecode, uid,
  type ACodec, type Container, type Field, type FilterItem, type MediaInfo, type Plan, type RateMode, type Settings, type StreamInfo, type Tool, type VCodec,
} from '../engine';
import { addFilter, api, fpsOf, getPb, mutate, pickBinary, runVariant, set, toast, transport, useStore, type MediaItem } from './store';
import { AnchorGrid, Badge, Group, Icon, Menu, Num, PathField, Row, Segmented, Select, Switch, Text } from './controls';

const TABS: [string, string][] = [['info', 'Probe'], ['video', 'Video'], ['audio', 'Audio'], ['filters', 'Filters'], ['tracks', 'Tracks'], ['output', 'Output']];
type M = (fn: (s: Settings) => void) => void;
const m: M = (fn) => mutate((s) => fn(s));

export function Inspector({ media, plan }: { media: MediaItem | null; plan: Plan | null }) {
  const tab = useStore((s) => s.tab);
  return (
    <>
      <div className="tabs">{TABS.map(([ic, l], i) => <button key={l} className={i === tab ? 'on' : ''} onClick={() => set({ tab: i })} title={`${l} (⌘${i + 1})`}><Icon n={ic} />{l}</button>)}</div>
      <div className="scroll">
        {!media ? <div className="empty">Select an item in the media bin to inspect and configure it.</div>
          : tab === 0 ? <ProbeTab media={media} />
            : tab === 1 ? <VideoTab s={media.settings} info={media.info} plan={plan} />
              : tab === 2 ? <AudioTab s={media.settings} info={media.info} plan={plan} />
                : tab === 3 ? <FiltersTab s={media.settings} />
                  : tab === 4 ? <TracksTab s={media.settings} info={media.info} fps={fpsOf(media)} />
                    : <OutputTab s={media.settings} media={media} plan={plan} />}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Probe
const KV = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="kv">{rows.filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false).map(([k, v]) => <FragmentRow key={k} k={k} v={v} />)}</dl>;
const FragmentRow = ({ k, v }: { k: string; v: ReactNode }) => <><dt>{k}</dt><dd>{v}</dd></>;
const pretty = (x: string) => (x && x !== 'unknown' ? x : '');
function streamRows(s: StreamInfo): [string, ReactNode][] {
  if (s.type === 'video') return [
    ['Codec', s.codecLong || s.codec], ['Profile', [s.profile, s.level && `Level ${Number(s.level) > 9 && s.codec !== 'hevc' ? (Number(s.level) / 10).toFixed(1) : s.level}`].filter(Boolean).join(' · ')],
    ['Resolution', `${s.width} × ${s.height}`], ['Aspect', [s.dar && `DAR ${s.dar}`, s.sar && `SAR ${s.sar}`].filter(Boolean).join(' · ')],
    ['Pixel Format', <span className="mono">{s.pixFmt}</span>], ['Bit Depth', `${s.bitDepth}-bit${s.hasAlpha ? ' + alpha' : ''}`],
    ['Color Space', pretty(s.colorSpace)], ['Primaries', pretty(s.colorPrimaries)], ['Transfer', pretty(s.colorTransfer) && `${s.colorTransfer}${s.colorTransfer === 'smpte2084' ? ' (PQ)' : s.colorTransfer === 'arib-std-b67' ? ' (HLG)' : ''}`], ['Range', pretty(s.colorRange)],
    ['Frame Rate', `${Number(s.fps.toFixed(3))} fps${s.fpsStr.includes('/') ? ` (${s.fpsStr})` : ''}`], ['Timing', s.vfr ? `Variable · avg ${s.avgFps.toFixed(3)} fps` : 'Constant (CFR)'],
    ['Scan', pretty(s.fieldOrder) && (s.fieldOrder === 'progressive' ? 'Progressive' : `Interlaced (${s.fieldOrder})`)], ['Rotation', s.rotation ? `${s.rotation}°` : ''],
    ['Bitrate', s.bitrate ? bitrate(s.bitrate) : ''], ['Duration', s.duration ? clock(s.duration, true) : ''], ['Frames', s.frames ? s.frames.toLocaleString() : ''],
  ];
  if (s.type === 'audio') return [
    ['Codec', s.codecLong || s.codec], ['Profile', s.profile], ['Sample Rate', s.sampleRate ? `${(s.sampleRate / 1000).toFixed(1)} kHz` : ''], ['Channels', `${s.channels}${s.channelLayout ? ` (${s.channelLayout})` : ''}`],
    ['Sample Format', <span className="mono">{s.sampleFmt}</span>], ['Bitrate', s.bitrate ? bitrate(s.bitrate) : ''], ['Duration', s.duration ? clock(s.duration, true) : ''],
  ];
  return [['Codec', s.codecLong || s.codec], ['Duration', s.duration ? clock(s.duration, true) : '']];
}
const LETTER = { video: 'v', audio: 'a', subtitle: 's', attachment: 't', data: 'd' } as const;
function ProbeTab({ media }: { media: MediaItem }) {
  const i = media.info; if (!i) return <div className="empty">{media.status === 'error' ? media.error : 'Analyzing with ffprobe…'}</div>;
  const skip = new Set(['language', 'title', 'handler_name', 'vendor_id']);
  return (
    <>
      <Group title="Container" extra={<button className="btn sm ghost" onClick={() => { api().copy(JSON.stringify(i, null, 2)); toast('Probe data copied as JSON'); }}><Icon n="copy" />JSON</button>}>
        <KV rows={[['File', i.name], ['Folder', <span title={i.path}>{i.path.slice(0, i.path.length - i.name.length - 1)}</span>], ['Format', i.formatLong || i.formatName], ['Format ID', <span className="mono">{i.formatName}</span>],
          ['Duration', `${clock(i.duration, true)} · ${timecode(i.duration, fpsOf(media))}`], ['Size', `${bytes(i.size)} (${i.size.toLocaleString()} bytes)`], ['Bitrate', bitrate(i.bitrate)],
          ['Start Time', i.startTime ? `${i.startTime.toFixed(3)} s` : ''], ['Streams', ['video', 'audio', 'subtitle'].map((t) => { const n = i.streams.filter((x) => x.type === t).length; return n ? `${n} ${t}` : ''; }).filter(Boolean).join(' · ')]]} />
      </Group>
      <Group title="Streams">
        {i.streams.map((s) => (
          <div className="stream" key={s.index}>
            <header>
              <span className={`pill ${LETTER[s.type]}`}>0:{LETTER[s.type]}:{s.typeIndex}</span><b style={{ fontWeight: 600 }}>{s.codec.toUpperCase()}</b>
              {s.hdr && <Badge tone="amber">{s.hdr}</Badge>}{s.type === 'video' && s.bitDepth >= 10 && <Badge tone="purple">{s.bitDepth}-Bit</Badge>}{s.vfr && <Badge tone="red">VFR</Badge>}{s.attachedPic && <Badge>Cover Art</Badge>}
              {s.language && <Badge>{s.language}</Badge>}{s.isDefault && <Badge tone="blue">Default</Badge>}{s.isForced && <Badge tone="teal">Forced</Badge>}
            </header>
            <KV rows={[['Title', s.title], ...streamRows(s), ...Object.entries(s.tags).filter(([k]) => !skip.has(k)).slice(0, 8).map(([k, v]) => [k, v] as [string, ReactNode])]} />
          </div>
        ))}
      </Group>
      {i.chapters.length > 0 && <Group title={`Chapters · ${i.chapters.length}`}>
        <dl className="kv">{i.chapters.map((c, n) => <FragmentRow key={n} k={clock(c.start)} v={<span style={{ cursor: 'pointer' }} onClick={() => transport.seek(c.start)}>{c.title}</span>} />)}</dl>
      </Group>}
      {Object.keys(i.tags).length > 0 && <Group title="Metadata Tags"><KV rows={Object.entries(i.tags)} /></Group>}
    </>
  );
}

// ------------------------------------------------------------------ Video
const FPS: [string, string][] = [['', 'Same as source'], ['24000/1001', '23.976'], ['24', '24'], ['25', '25'], ['30000/1001', '29.97'], ['30', '30'], ['50', '50'], ['60000/1001', '59.94'], ['60', '60']];
const Note = ({ children }: { children: ReactNode }) => <div className="hint" style={{ paddingLeft: 12 }}>{children}</div>;
function VideoTab({ s, info, plan }: { s: Settings; info: MediaInfo | null; plan: Plan | null }) {
  const caps = useStore((x) => x.caps); const c = CONTAINERS[s.container]; const v = s.video; const eff = plan?.effective.vcodec ?? v.codec;
  const usesCodec = ['transcode', 'concat', 'hls', 'dash'].includes(s.tool);
  if (!usesCodec) return <><Note>{TOOL_LABEL[s.tool]} has its own encoder. Its options are on the Output tab; filters and retiming still apply.</Note><Retime s={s} /></>;
  if (c.audioOnly && s.tool === 'transcode') return <Note>{c.label} is an audio-only container, so no video is written.</Note>;
  const enc = eff === 'none' ? v.codec : eff; const copy = enc === 'copy'; const pr = isProRes(enc); const vt = isVT(enc); const range = CRF_RANGE[enc as VCodec];
  const modes: [RateMode, string][] = [['crf', 'Quality'], ['bitrate', 'Bitrate'], ['cbr', 'CBR'], ['2pass', '2-Pass'], ['size', 'File Size']];
  const audioCount = s.audio.disabled ? 0 : Math.max(1, s.tracks.filter((t) => t.type === 'audio' && t.enabled).length);
  const budget = sizeBudget(s, info?.duration ?? 0, info?.streams.filter((x) => x.type === 'audio') ?? [], audioCount);
  return (
    <>
      <Group title="Encoder" extra={plan?.badges.includes('VideoToolbox') ? <Badge tone="blue">VideoToolbox</Badge> : null}>
        <Row label="Codec"><Select value={v.codec} options={c.v.map((k) => [k, `${VCODEC_LABEL[k]}${caps && k !== 'copy' && !caps.encoders.includes(k) ? ' — unavailable' : ''}`])} onChange={(k) => m((x) => { x.video.codec = k; if (k === 'copy' && x.trim.enabled) x.trim.mode = 'keyframe'; })} /></Row>
        {v.codec === 'copy' && enc !== 'copy' && <div className="hint" style={{ color: '#FFC66E' }}>Re-encoding as {VCODEC_LABEL[enc as VCodec]} because active settings need it. See the command dock.</div>}
        {copy && <div className="hint">Zero re-encode fast path. Video bits pass through untouched.</div>}
        {pr && <>
          <Row label="Profile"><Select value={String(v.proresProfile)} options={PRORES_PROFILES.map((p, i) => [String(i), `ProRes ${p}`])} onChange={(p) => m((x) => { x.video.proresProfile = Number(p); if (Number(p) < 4) x.video.alpha = false; })} /></Row>
          <Row label="Alpha Channel" disabled={v.proresProfile < 4 || enc !== 'prores_ks'}><Switch on={v.alpha} onChange={(on) => m((x) => { x.video.alpha = on; })} /></Row>
        </>}
      </Group>
      {!copy && !pr && <Group title="Rate Control">
        <div style={{ padding: '2px 12px 6px' }}><Segmented full value={v.rateMode} options={modes} onChange={(k) => m((x) => { x.video.rateMode = k; })} /></div>
        {v.rateMode === 'crf' && (vt
          ? <Row label="Quality" title="-q:v: VideoToolbox constant quality, higher is better"><Num slider value={v.vtQuality} min={1} max={100} def={65} onChange={(n) => m((x) => { x.video.vtQuality = n; })} /></Row>
          : <Row label="CRF" title="-crf: lower is higher quality"><Num slider value={v.crf} min={range?.[0] ?? 0} max={range?.[1] ?? 51} def={range?.[2] ?? 20} onChange={(n) => m((x) => { x.video.crf = n; })} /></Row>)}
        {v.rateMode === 'crf' && !vt && <div className="hint">{v.crf === 0 && enc === 'libx264' ? 'Mathematically lossless.' : v.crf <= 18 ? 'Visually transparent, large files.' : v.crf <= 24 ? 'High quality for delivery.' : v.crf <= 30 ? 'Smaller files, visible softening.' : 'Low bitrate.'}</div>}
        {v.rateMode !== 'crf' && v.rateMode !== 'size' && <Row label="Bitrate"><Num value={v.bitrateK} min={50} max={400000} step={50} def={6000} unit="kb/s" onChange={(n) => m((x) => { x.video.bitrateK = n; })} /></Row>}
        {(v.rateMode === 'bitrate' || v.rateMode === '2pass') && <>
          <Row label="Max Rate" title="-maxrate (0 = unconstrained)"><Num value={v.maxrateK} min={0} max={400000} step={50} def={0} unit="kb/s" onChange={(n) => m((x) => { x.video.maxrateK = n; })} /></Row>
          <Row label="Buffer" title="-bufsize (0 = encoder default)"><Num value={v.bufsizeK} min={0} max={800000} step={50} def={0} unit="kb/s" onChange={(n) => m((x) => { x.video.bufsizeK = n; })} /></Row>
        </>}
        {v.rateMode === 'size' && <>
          <Row label="Target Size"><Num value={v.targetMB} min={0.1} max={100000} step={0.5} def={25} unit="MB" onChange={(n) => m((x) => { x.video.targetMB = n; })} />{[10, 25, 50].map((n) => <button key={n} className={`btn sm${v.targetMB === n ? ' on' : ''}`} onClick={() => m((x) => { x.video.targetMB = n; })}>{n}</button>)}</Row>
          <div className="hint num" style={budget.ok ? undefined : { color: '#FF8A82' }}>
            {budget.duration ? <>Video <b>{budget.videoK.toLocaleString()} kb/s</b> + audio {Math.round(budget.audioK)} kb/s over {clock(budget.duration)}{supports2Pass(enc as VCodec) ? ' · two-pass' : ''}</> : 'Needs a known duration.'}
          </div>
        </>}
        {v.rateMode === '2pass' && !supports2Pass(enc as VCodec) && <div className="hint">This encoder runs single-pass at the target bitrate.</div>}
      </Group>}
      {!copy && <Group title="Encoding">
        {!pr && !vt && <Row label="Preset" title="-preset"><Select value={v.preset} options={X_PRESETS.map((p) => [p, p])} onChange={(p) => m((x) => { x.video.preset = p; })} /></Row>}
        {(enc === 'libx264' || enc === 'libx265') && <Row label="Tune" title="-tune"><Select value={v.tune} options={TUNES.map((t) => [t, t || 'None'])} onChange={(t) => m((x) => { x.video.tune = t; })} /></Row>}
        {!pr && <Row label="Pixel Format" title="-pix_fmt"><Select value={v.pixFmt} options={PIX_FMTS.map((p) => [p, p === 'auto' ? 'Automatic' : p])} onChange={(p) => m((x) => { x.video.pixFmt = p; })} /></Row>}
        {!pr && <Row label="Profile" title="-profile:v"><Text mono value={v.profile} placeholder="auto (e.g. high, main10)" onChange={(t) => m((x) => { x.video.profile = t.trim(); })} /></Row>}
        {!pr && <Row label="Level" title="-level"><Text mono value={v.level} placeholder="auto (e.g. 4.1)" onChange={(t) => m((x) => { x.video.level = t.trim(); })} /></Row>}
        {!pr && <Row label="Keyframes" title="-g: keyframe interval in frames (0 = encoder default)"><Num value={v.gop} min={0} max={600} def={0} unit="fr" onChange={(n) => m((x) => { x.video.gop = n; })} /></Row>}
        <Row label="Frame Rate" title="-r"><Select value={v.fps} options={FPS} onChange={(f) => m((x) => { x.video.fps = f; })} /></Row>
        <Row label="Conform CFR" title="-fps_mode cfr: constant frame rate from VFR sources"><Switch on={v.cfr} onChange={(on) => m((x) => { x.video.cfr = on; })} />{info?.streams.some((x) => x.vfr) && <Badge tone="red">Source is VFR</Badge>}</Row>
        {(enc.includes('265') || enc.includes('hevc')) && <Row label="Apple hvc1 Tag" title="-tag:v hvc1" disabled={!['mp4', 'mov'].includes(s.container)}><Switch on={v.hvc1} onChange={(on) => m((x) => { x.video.hvc1 = on; })} /></Row>}
        <Row label="HW Decode" title="-hwaccel videotoolbox"><Switch on={v.hwDecode} onChange={(on) => m((x) => { x.video.hwDecode = on; })} /></Row>
      </Group>}
      {v.codec === 'copy' && enc === 'copy' && s.tool === 'transcode' && (s.container === 'mp4' || s.container === 'mov') && info?.streams.some((x) => x.codec === 'hevc') && <Group title="Compatibility"><Row label="Apple hvc1 Tag"><Switch on={v.hvc1} onChange={(on) => m((x) => { x.video.hvc1 = on; })} /></Row></Group>}
      <Retime s={s} />
    </>
  );
}
function Retime({ s }: { s: Settings }) {
  return (
    <Group title="Retiming">
      <Row label="Speed" title="setpts + atempo (pitch-corrected)"><Num value={s.speed} min={0.1} max={100} step={0.05} def={1} unit="×" onChange={(n) => m((x) => { x.speed = n; })} />{[0.5, 1, 2, 4].map((n) => <button key={n} className={`btn sm${s.speed === n ? ' on' : ''}`} onClick={() => m((x) => { x.speed = n; })}>{n}×</button>)}</Row>
      <Row label="Reverse" title="reverse + areverse (buffers the whole clip in memory)"><Switch on={s.reverse} onChange={(on) => m((x) => { x.reverse = on; })} /></Row>
      <Row label="Interpolate" title="minterpolate: motion-compensated frame synthesis"><Switch on={s.interpolate.enabled} onChange={(on) => m((x) => { x.interpolate.enabled = on; })} />{s.interpolate.enabled && <Num value={s.interpolate.fps} min={12} max={240} def={60} unit="fps" onChange={(n) => m((x) => { x.interpolate.fps = n; })} />}</Row>
      {s.reverse && <div className="hint">Reverse holds every frame in RAM. Trim to a short range first.</div>}
    </Group>
  );
}

// ------------------------------------------------------------------ Audio
function AudioTab({ s, info, plan }: { s: Settings; info: MediaInfo | null; plan: Plan | null }) {
  const caps = useStore((x) => x.caps); const c = CONTAINERS[s.container]; const a = s.audio; const eff = plan?.effective.acodec ?? a.codec;
  const lossy = LOSSY_AUDIO.includes((eff === 'none' ? a.codec : eff) as ACodec); const off = a.disabled; const hasAudio = !info || info.streams.some((x) => x.type === 'audio');
  const lufs = (I: number, TP: number, LRA: number) => m((x) => { x.audio.loudness = 'loudnorm'; x.audio.lufs = I; x.audio.truePeak = TP; x.audio.lra = LRA; });
  return (
    <>
      {!hasAudio && <Note>The source has no audio streams.</Note>}
      <Group title="Encoder">
        <Row label="Codec" disabled={off}><Select value={a.codec} options={(s.tool === 'extractAudio' ? (Object.keys(ACODEC_LABEL) as ACodec[]) : c.a).map((k) => [k, `${ACODEC_LABEL[k]}${caps && k !== 'copy' && !caps.encoders.includes(k) ? ' — unavailable' : ''}`])} onChange={(k) => m((x) => { x.audio.codec = k; })} /></Row>
        {a.codec === 'copy' && eff !== 'copy' && eff !== 'none' && <div className="hint" style={{ color: '#FFC66E' }}>Re-encoding as {ACODEC_LABEL[eff as ACodec]} because processing is active.</div>}
        <Row label="Bitrate" disabled={off || !lossy || eff === 'copy'}><Select value={String(a.bitrateK)} options={[64, 96, 128, 160, 192, 256, 320, 384, 448, 640].map((k) => [String(k), `${k} kb/s`])} onChange={(k) => m((x) => { x.audio.bitrateK = Number(k); })} /></Row>
        <Row label="Sample Rate" disabled={off}><Select value={a.sampleRate} options={[['source', 'Same as source'], ['44100', '44.1 kHz'], ['48000', '48 kHz'], ['96000', '96 kHz']]} onChange={(r) => m((x) => { x.audio.sampleRate = r; })} /></Row>
        <Row label="Channels" disabled={off}><Select value={a.channels} options={[['source', 'Same as source'], ['stereo', 'Stereo'], ['mono', 'Mono'], ['5.1', '5.1 Surround'], ['center', 'Dialogue (center channel)']]} onChange={(k) => m((x) => { x.audio.channels = k; })} /></Row>
      </Group>
      <Group title="Loudness">
        <div style={{ padding: '2px 12px 6px' }}><Segmented full value={a.loudness} options={[['off', 'Off'], ['loudnorm', 'EBU R128'], ['dynaudnorm', 'Dynamic']]} onChange={(k) => m((x) => { x.audio.loudness = k; })} /></div>
        {a.loudness === 'loudnorm' && <>
          <div style={{ padding: '0 12px 6px', display: 'flex', gap: 5 }}>
            {([['Streaming −14', -14, -1, 11], ['Apple / Podcast −16', -16, -1.5, 11], ['Broadcast −23', -23, -2, 7]] as const).map(([l, I, TP, LRA]) => <button key={l} className={`btn sm${a.lufs === I ? ' on' : ''}`} style={{ flex: 1, justifyContent: 'center' }} onClick={() => lufs(I, TP, LRA)}>{l}</button>)}
          </div>
          <Row label="Integrated" title="loudnorm I"><Num slider value={a.lufs} min={-40} max={-5} step={0.5} def={-16} unit="LUFS" onChange={(n) => m((x) => { x.audio.lufs = n; })} /></Row>
          <Row label="True Peak" title="loudnorm TP"><Num slider value={a.truePeak} min={-9} max={0} step={0.1} def={-1.5} unit="dBTP" onChange={(n) => m((x) => { x.audio.truePeak = n; })} /></Row>
          <Row label="Range" title="loudnorm LRA"><Num slider value={a.lra} min={1} max={20} step={0.5} def={11} unit="LU" onChange={(n) => m((x) => { x.audio.lra = n; })} /></Row>
        </>}
        {a.loudness === 'dynaudnorm' && <div className="hint" style={{ paddingLeft: 12 }}>Evens out quiet and loud passages over time without a fixed loudness target.</div>}
      </Group>
      <Group title="Signal">
        <Row label="Gain" title="volume"><Num slider value={a.gainDb} min={-30} max={30} step={0.5} def={0} unit="dB" onChange={(n) => m((x) => { x.audio.gainDb = n; })} /></Row>
        <Row label="Fade In" title="afade t=in"><Num value={a.fadeIn} min={0} max={60} step={0.1} def={0} unit="s" onChange={(n) => m((x) => { x.audio.fadeIn = n; })} /></Row>
        <Row label="Fade Out" title="afade t=out"><Num value={a.fadeOut} min={0} max={60} step={0.1} def={0} unit="s" onChange={(n) => m((x) => { x.audio.fadeOut = n; })} /></Row>
        <Row label="High-pass" title="highpass f= (0 = off)"><Num value={a.highpass} min={0} max={2000} step={5} def={0} unit="Hz" onChange={(n) => m((x) => { x.audio.highpass = n; })} /></Row>
        <Row label="Low-pass" title="lowpass f= (0 = off)"><Num value={a.lowpass} min={0} max={22000} step={100} def={0} unit="Hz" onChange={(n) => m((x) => { x.audio.lowpass = n; })} /></Row>
        <Row label="Trim Silence" title="silenceremove"><Switch on={a.silenceTrim} onChange={(on) => m((x) => { x.audio.silenceTrim = on; })} />{a.silenceTrim && <Num value={a.silenceDb} min={-90} max={-20} def={-50} unit="dB" onChange={(n) => m((x) => { x.audio.silenceDb = n; })} />}</Row>
      </Group>
      <Group title="Audio-Only Workflows">
        <div style={{ padding: '4px 12px', display: 'flex', gap: 6 }}>
          <button className="btn" style={{ flex: 1, justifyContent: 'center' }} disabled={!hasAudio} title="Writes each enabled audio track to its own file without re-encoding" onClick={() => runVariant((x) => { x.tool = 'extractAudio'; x.audio.codec = 'copy'; x.audio.loudness = 'off'; x.audio.gainDb = 0; x.audio.fadeIn = 0; x.audio.fadeOut = 0; x.audio.highpass = 0; x.audio.lowpass = 0; x.audio.silenceTrim = false; x.audio.channels = 'source'; x.audio.sampleRate = 'source'; x.speed = 1; x.reverse = false; })}><Icon n="export" />Extract Audio Track(s)</button>
        </div>
        <Row label="Strip All Audio" title="-an"><Switch on={a.disabled} onChange={(on) => m((x) => { x.audio.disabled = on; })} /></Row>
      </Group>
    </>
  );
}

// ------------------------------------------------------------------ Filters
function FieldCtl({ f, item }: { f: Field; item: FilterItem }) {
  const val = item.p[f.k]; const up = (v: unknown) => mutate((s) => { const x = s.filters.find((y) => y.id === item.id); if (x) x.p[f.k] = v; });
  switch (f.kind) {
    case 'num': return <Num slider={f.max !== undefined && f.max <= 15000 && (f.max - (f.min ?? 0)) / (f.step ?? 1) <= 400} value={Number(val)} min={f.min} max={f.max} step={f.step} def={f.def} unit={f.unit} onChange={up} />;
    case 'sel': return <Select value={String(val)} options={f.opts!} onChange={up} />;
    case 'bool': return <Switch on={!!val} onChange={up} />;
    case 'color': return <><input type="color" className="color" value={String(val)} onChange={(e) => up(e.target.value.toUpperCase())} /><span className="mono" style={{ color: 'var(--t2)' }}>{String(val)}</span></>;
    case 'text': return <Text value={String(val)} onChange={up} />;
    case 'anchor': return <><AnchorGrid value={String(val)} onChange={up} /><span style={{ color: 'var(--t2)', fontSize: 11 }}>{f.opts?.find(([k]) => k === val)?.[1]}</span></>;
    case 'file': return <PathField value={String(val)} onClear={() => up('')} onPick={async () => { const [p] = await api().openFiles({ title: f.label, filters: [{ name: f.label, extensions: f.ext ?? ['*'] }] }); if (p) up(p); }} />;
  }
}
function FiltersTab({ s }: { s: Settings }) {
  const sel = useStore((x) => x.selFilter); const caps = useStore((x) => x.caps); const [menu, setMenu] = useState<DOMRect | null>(null); const [drag, setDrag] = useState<string | null>(null); const [over, setOver] = useState<string | null>(null);
  const move = (from: string, to: string) => mutate((x) => { const a = x.filters.findIndex((f) => f.id === from), b = x.filters.findIndex((f) => f.id === to); if (a < 0 || b < 0 || a === b) return; const [it] = x.filters.splice(a, 1); x.filters.splice(b, 0, it); });
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderBottom: '1px solid var(--hair)' }}>
        <button className="btn" onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}><Icon n="plus" />Add Filter</button>
        <span className="stat" style={{ flex: 1 }}>Applied top to bottom</span>
        {s.filters.length > 0 && <button className="btn sm ghost danger" onClick={() => m((x) => { x.filters = []; })}>Clear</button>}
      </div>
      {menu && <Menu anchor={menu} onClose={() => setMenu(null)}>
        {(['Geometry', 'Color & Restoration', 'Compositing & Overlays'] as const).map((g) => <div key={g}><div className="mh">{g}</div>{FILTERS.filter((f) => f.group === g).map((f) => <button key={f.type} onClick={() => addFilter(f.type)}>{f.label}<small>{f.ff}</small></button>)}</div>)}
      </Menu>}
      {!s.filters.length && <div className="empty">No filters. Add geometry, color, restoration or overlay filters; each one appends to the <span className="mono">-vf</span> chain in order, and the viewer's output side shows the result.</div>}
      {s.filters.map((f, i) => {
        const def = filterDef(f.type); const open = sel === f.id; const missing = caps && !caps.filters.includes(def.ff);
        return (
          <div key={f.id} className={`fitem${open ? ' sel' : ''}${f.enabled ? '' : ' off'}${over === f.id && drag !== f.id ? ' over' : ''}`}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(f.id); } }} onDrop={() => { if (drag) move(drag, f.id); setDrag(null); setOver(null); }}>
            <header draggable onDragStart={(e) => { setDrag(f.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDrag(null); setOver(null); }} onClick={() => set({ selFilter: open ? null : f.id })}>
              <span className="grip"><Icon n="grip" /></span>
              <span onClick={(e) => e.stopPropagation()}><Switch on={f.enabled} onChange={(on) => mutate((x) => { const y = x.filters.find((z) => z.id === f.id); if (y) y.enabled = on; })} /></span>
              <span className="nm">{def.label}</span>{missing && <Badge tone="red">not in this build</Badge>}<span className="mono" style={{ color: 'var(--t3)' }}>{def.ff}</span>
              <button className="btn sm icon ghost" disabled={i === 0} title="Move up" onClick={(e) => { e.stopPropagation(); move(f.id, s.filters[i - 1].id); }}><Icon n="up" /></button>
              <button className="btn sm icon ghost" disabled={i === s.filters.length - 1} title="Move down" onClick={(e) => { e.stopPropagation(); move(f.id, s.filters[i + 1].id); }}><Icon n="down" /></button>
              <button className="btn sm icon ghost danger" title="Remove" onClick={(e) => { e.stopPropagation(); mutate((x) => { x.filters = x.filters.filter((z) => z.id !== f.id); }); }}><Icon n="trash" /></button>
            </header>
            {open && <div className="fbody">
              {def.fields.filter((fd) => !fd.show || fd.show(f.p)).map((fd) => <Row key={fd.k} label={fd.label}><FieldCtl f={fd} item={f} /></Row>)}
              {f.type === 'crop' && <div className="hint" style={{ paddingLeft: 10 }}>Drag the box in the viewer. Coordinates are in source pixels, so keep Crop above filters that resize.</div>}
              {f.type === 'tonemap' && <div className="hint" style={{ paddingLeft: 10 }}>Converts PQ/HLG to Rec.709 and tags the output as SDR. Needs an FFmpeg build with zscale (libzimg).</div>}
            </div>}
          </div>
        );
      })}
    </>
  );
}

// ------------------------------------------------------------------ Tracks
function TracksTab({ s, info, fps }: { s: Settings; info: MediaInfo | null; fps: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const swap = (i: number, j: number) => m((x) => { const t = x.tracks; [t[i], t[j]] = [t[j], t[i]]; });
  const addExt = async (type: 'audio' | 'subtitle') => {
    const files = await api().openFiles({ title: type === 'audio' ? 'Add External Audio' : 'Add Subtitle File', multi: true, filters: [type === 'audio' ? { name: 'Audio', extensions: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ac3', 'eac3', 'opus', 'ogg', 'mka'] } : { name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }] });
    if (files.length) m((x) => { for (const path of files) x.externals.push({ id: uid('e'), path, type, language: 'eng', title: '', isDefault: false, isForced: false }); });
  };
  const chapters = s.markers.filter((k) => k.kind === 'chapter');
  return (
    <>
      <Group title="Source Tracks" extra={<span className="stat">order = output order</span>}>
        {!s.tracks.length && <div className="empty">Tracks appear after the file is probed.</div>}
        {s.tracks.map((t, i) => {
          const src = info?.streams.find((x) => x.type === t.type && x.typeIndex === t.typeIndex); const L = LETTER[t.type];
          const desc = !src ? '' : t.type === 'video' ? `${src.codec} · ${src.width}×${src.height}${src.attachedPic ? ' · cover art' : ''}` : t.type === 'audio' ? `${src.codec} · ${src.channelLayout || `${src.channels} ch`} · ${(src.sampleRate / 1000).toFixed(1)} kHz` : src.codec;
          const up = (fn: (x: typeof t) => void) => m((x) => { const y = x.tracks.find((z) => z.key === t.key); if (y) fn(y); });
          return (
            <div key={t.key} className={`trk${t.enabled ? '' : ' off'}`}>
              <Switch on={t.enabled} onChange={(on) => up((x) => { x.enabled = on; })} />
              <span className={`pill ${L}`} style={{ marginLeft: 14 }} title={`-map 0:${t.key}`}>0:{t.key}</span>
              <span className="info" onClick={() => setOpen(open === t.key ? null : t.key)} style={{ cursor: 'pointer' }}>{[t.language, t.title, desc].filter(Boolean).join(' · ')}</span>
              <span style={{ display: 'flex', gap: 2 }}>
                {t.isDefault && <Badge tone="blue">D</Badge>}{t.isForced && <Badge tone="teal">F</Badge>}
                <button className="btn sm icon ghost" disabled={i === 0} onClick={() => swap(i, i - 1)}><Icon n="up" /></button>
                <button className="btn sm icon ghost" disabled={i === s.tracks.length - 1} onClick={() => swap(i, i + 1)}><Icon n="down" /></button>
              </span>
              {open === t.key && <div className="edit">
                <div style={{ width: 52 }}><Text mono value={t.language} placeholder="und" onChange={(v) => up((x) => { x.language = v.trim().toLowerCase().slice(0, 3); })} /></div>
                <Text value={t.title} placeholder="Track title" onChange={(v) => up((x) => { x.title = v; })} />
                <button className={`btn sm${t.isDefault ? ' on' : ''}`} onClick={() => up((x) => { x.isDefault = !x.isDefault; })}>Default</button>
                <button className={`btn sm${t.isForced ? ' on' : ''}`} onClick={() => up((x) => { x.isForced = !x.isForced; })}>Forced</button>
              </div>}
            </div>
          );
        })}
        <div className="hint" style={{ paddingLeft: 12 }}>Click a track to edit its language (ISO 639-2), title and disposition.</div>
      </Group>
      <Group title="External Tracks" extra={<><button className="btn sm ghost" onClick={() => addExt('audio')}><Icon n="plus" />Audio</button><button className="btn sm ghost" onClick={() => addExt('subtitle')}><Icon n="plus" />Subtitle</button></>}>
        {!s.externals.length && <div className="empty" style={{ padding: '8px 16px' }}>Mux extra audio or .srt / .vtt / .ass subtitle files into the container without touching the video.</div>}
        {s.externals.map((e, i) => {
          const up = (fn: (x: typeof e) => void) => m((x) => { const y = x.externals.find((z) => z.id === e.id); if (y) fn(y); });
          return (
            <div key={e.id} className="trk">
              <span /><span className={`pill ${e.type === 'audio' ? 'a' : 's'}`}>{i + 1}:{e.type === 'audio' ? 'a:0' : '0'}</span><span className="info" title={e.path}>{e.path.split(/[\\/]/).pop()}</span>
              <button className="btn sm icon ghost danger" onClick={() => m((x) => { x.externals = x.externals.filter((z) => z.id !== e.id); })}><Icon n="trash" /></button>
              <div className="edit">
                <div style={{ width: 52 }}><Text mono value={e.language} placeholder="und" onChange={(v) => up((x) => { x.language = v.trim().toLowerCase().slice(0, 3); })} /></div>
                <Text value={e.title} placeholder="Track title" onChange={(v) => up((x) => { x.title = v; })} />
                <button className={`btn sm${e.isDefault ? ' on' : ''}`} onClick={() => up((x) => { x.isDefault = !x.isDefault; })}>Default</button>
                <button className={`btn sm${e.isForced ? ' on' : ''}`} onClick={() => up((x) => { x.isForced = !x.isForced; })}>Forced</button>
              </div>
            </div>
          );
        })}
      </Group>
      <Group title="Metadata">
        <Row label="Title"><Text value={s.meta.title} placeholder={info?.tags.title ?? ''} onChange={(v) => m((x) => { x.meta.title = v; })} /></Row>
        <Row label="Artist"><Text value={s.meta.artist} placeholder={info?.tags.artist ?? ''} onChange={(v) => m((x) => { x.meta.artist = v; })} /></Row>
        <Row label="Copyright"><Text value={s.meta.copyright} placeholder={info?.tags.copyright ?? ''} onChange={(v) => m((x) => { x.meta.copyright = v; })} /></Row>
        <Row label="Comment"><Text value={s.meta.comment} onChange={(v) => m((x) => { x.meta.comment = v; })} /></Row>
        <Row label="Creation Time"><Text mono value={s.meta.creationTime} placeholder={info?.tags.creation_time ?? '2026-01-31T12:00:00Z'} onChange={(v) => m((x) => { x.meta.creationTime = v.trim(); })} /><button className="btn sm" onClick={() => m((x) => { x.meta.creationTime = new Date().toISOString().replace(/\.\d+Z$/, 'Z'); })}>Now</button></Row>
        <Row label="Strip Metadata" title="-map_metadata -1: removes title, device, GPS and all other global tags"><Switch on={s.meta.strip} onChange={(on) => m((x) => { x.meta.strip = on; })} /></Row>
      </Group>
      <Group title="Repair & Chapters">
        <Row label="Fix Timestamps" title="-fflags +genpts+igndts"><Switch on={s.meta.fixTimestamps} onChange={(on) => m((x) => { x.meta.fixTimestamps = on; })} /></Row>
        <Row label="Write Chapters" title="Chapter markers become chapters in the output"><Switch on={s.meta.writeChapters} onChange={(on) => m((x) => { x.meta.writeChapters = on; })} /><span className="stat">{chapters.length} marker{chapters.length === 1 ? '' : 's'}</span></Row>
        {chapters.map((k) => (
          <Row key={k.id} label={timecode(k.time, fps)}>
            <Text value={k.title} onChange={(v) => m((x) => { const y = x.markers.find((z) => z.id === k.id); if (y) y.title = v; })} />
            <button className="btn sm icon ghost" title="Go to" onClick={() => transport.seek(k.time)}><Icon n="next" /></button>
            <button className="btn sm icon ghost danger" onClick={() => m((x) => { x.markers = x.markers.filter((z) => z.id !== k.id); })}><Icon n="trash" /></button>
          </Row>
        ))}
      </Group>
    </>
  );
}

// ------------------------------------------------------------------ Output
const FMT3: ['png' | 'tiff' | 'jpg', string][] = [['png', 'PNG'], ['tiff', 'TIFF'], ['jpg', 'JPEG']];
function OutputTab({ s, media, plan }: { s: Settings; media: MediaItem; plan: Plan | null }) {
  const sys = useStore((x) => x.sys); const caps = useStore((x) => x.caps); const medias = useStore((x) => x.medias);
  const usesContainer = s.tool === 'transcode' || s.tool === 'concat';
  return (
    <>
      <Group title="Mode">
        <Row label="Tool"><Select value={s.tool} options={(Object.keys(TOOL_LABEL) as Tool[]).map((t) => [t, TOOL_LABEL[t]])} onChange={(t) => m((x) => { x.tool = t; if (t === 'concat' && x.concat.inputs.length < 2) x.concat.inputs = medias.filter((y) => y.status === 'ready').map((y) => y.path); if (t === 'frame') x.frame.time = getPb().t; })} /></Row>
        {usesContainer && <Row label="Container"><Select value={s.container} options={(Object.keys(CONTAINERS) as Container[]).map((k) => [k, `${CONTAINERS[k].label} (.${CONTAINERS[k].ext})`])} onChange={(k) => m((x) => { x.container = k; fitCodecs(x); })} /></Row>}
        {usesContainer && ['mp4', 'mov', 'm4a'].includes(s.container) && <Row label="Web Faststart" title="-movflags +faststart"><Switch on={s.meta.faststart} onChange={(on) => m((x) => { x.meta.faststart = on; })} /></Row>}
      </Group>
      <ToolOptions s={s} medias={medias} media={media} />
      <Group title="Destination">
        <Row label="Folder"><PathField value={s.output.dir} placeholder="Same as source" onClear={() => m((x) => { x.output.dir = ''; })} onPick={async () => { const [d] = await api().openFiles({ title: 'Output Folder', dir: true }); if (d) m((x) => { x.output.dir = d; }); }} /></Row>
        <Row label="File Name"><Text value={s.output.name} placeholder={media.name.replace(/\.[^.]+$/, '')} onChange={(v) => m((x) => { x.output.name = v.replace(/[\\/:]/g, '').trim(); })} /></Row>
        <Row label="Overwrite" title="-y / -n"><Switch on={s.output.overwrite} onChange={(on) => m((x) => { x.output.overwrite = on; })} /></Row>
        {plan?.outputs.slice(0, 4).map((o) => <div key={o} className="hint mono" style={{ paddingLeft: 12, wordBreak: 'break-all', userSelect: 'text' }}>{o}</div>)}
        {plan && plan.outputs.length > 4 && <div className="hint" style={{ paddingLeft: 12 }}>and {plan.outputs.length - 4} more</div>}
      </Group>
      <Group title="Advanced" closed>
        <Row label="Custom Args" title="Appended before the output file"><Text mono value={s.extraArgs} placeholder="-x264-params keyint=48" onChange={(v) => m((x) => { x.extraArgs = v; })} /></Row>
      </Group>
      <Group title="FFmpeg" closed={!!sys?.ffmpeg}>
        <Row label="ffmpeg"><PathField value={sys?.ffmpeg ?? ''} placeholder="Not found" onPick={() => pickBinary('ffmpeg')} /></Row>
        <Row label="ffprobe"><PathField value={sys?.ffprobe ?? ''} placeholder="Not found" onPick={() => pickBinary('ffprobe')} /></Row>
        {caps && <div className="hint num" style={{ paddingLeft: 12 }}>Version {caps.version} · {caps.encoders.length} encoders · {caps.filters.length} filters{sys?.platform === 'darwin' ? (caps.encoders.includes('hevc_videotoolbox') ? ' · VideoToolbox available' : ' · no VideoToolbox') : ''}</div>}
      </Group>
    </>
  );
}
function ToolOptions({ s, medias, media }: { s: Settings; medias: MediaItem[]; media: MediaItem }) {
  switch (s.tool) {
    case 'gif': return (
      <Group title="GIF Engine">
        <Row label="Frame Rate"><Num slider value={s.gif.fps} min={10} max={50} def={15} unit="fps" onChange={(n) => m((x) => { x.gif.fps = n; })} /></Row>
        <Row label="Width"><Num value={s.gif.width} min={64} max={1920} step={2} def={480} unit="px" onChange={(n) => m((x) => { x.gif.width = n; })} /></Row>
        <Row label="Loop" title="0 = forever, -1 = play once"><Num value={s.gif.loop} min={-1} max={1000} def={0} onChange={(n) => m((x) => { x.gif.loop = n; })} /></Row>
        <Row label="Dithering"><Select value={s.gif.dither} options={[['bayer', 'Bayer (ordered)'], ['sierra2_4a', 'Sierra-2-4A'], ['sierra2', 'Sierra-2'], ['floyd_steinberg', 'Floyd–Steinberg'], ['none', 'None']]} onChange={(d) => m((x) => { x.gif.dither = d; })} /></Row>
        {s.gif.dither === 'bayer' && <Row label="Bayer Scale" title="Lower = stronger pattern, fewer bands"><Num slider value={s.gif.bayerScale} min={0} max={5} def={3} onChange={(n) => m((x) => { x.gif.bayerScale = n; })} /></Row>}
        <Row label="Palette"><Segmented full value={s.gif.statsMode} options={[['diff', 'Motion-weighted'], ['full', 'Whole frame']]} onChange={(d) => m((x) => { x.gif.statsMode = d; })} /></Row>
        <div className="hint" style={{ paddingLeft: 12 }}>One pass: split → palettegen → paletteuse. Trim on the timeline to choose the range.</div>
      </Group>
    );
    case 'webp': return (
      <Group title="Animated WebP">
        <Row label="Frame Rate"><Num slider value={s.webp.fps} min={5} max={60} def={20} unit="fps" onChange={(n) => m((x) => { x.webp.fps = n; })} /></Row>
        <Row label="Width"><Num value={s.webp.width} min={64} max={3840} step={2} def={640} unit="px" onChange={(n) => m((x) => { x.webp.width = n; })} /></Row>
        <Row label="Quality" disabled={s.webp.lossless}><Num slider value={s.webp.quality} min={1} max={100} def={75} onChange={(n) => m((x) => { x.webp.quality = n; })} /></Row>
        <Row label="Lossless"><Switch on={s.webp.lossless} onChange={(on) => m((x) => { x.webp.lossless = on; })} /></Row>
        <Row label="Loop" title="0 = forever"><Num value={s.webp.loop} min={0} max={1000} def={0} onChange={(n) => m((x) => { x.webp.loop = n; })} /></Row>
      </Group>
    );
    case 'frame': return (
      <Group title="Frame Export">
        <Row label="Format"><Segmented full value={s.frame.format} options={FMT3} onChange={(f) => m((x) => { x.frame.format = f; })} /></Row>
        <Row label="Time"><Num value={s.frame.time} min={0} max={media.info?.duration ?? 1e6} step={0.001} def={0} unit="s" onChange={(n) => m((x) => { x.frame.time = n; })} /><button className="btn sm" onClick={() => m((x) => { x.frame.time = getPb().t; })}>Playhead</button></Row>
      </Group>
    );
    case 'sequence': return (
      <Group title="Image Sequence">
        <Row label="Format"><Segmented full value={s.sequence.format} options={FMT3} onChange={(f) => m((x) => { x.sequence.format = f; })} /></Row>
        <Row label="Sample Rate" title="0 = every source frame"><Num value={s.sequence.fps} min={0} max={120} step={0.5} def={0} unit="fps" onChange={(n) => m((x) => { x.sequence.fps = n; })} /></Row>
        <div className="hint" style={{ paddingLeft: 12 }}>Writes <span className="mono">frame_%04d.{s.sequence.format}</span> into a new folder.</div>
      </Group>
    );
    case 'contact': return (
      <Group title="Contact Sheet">
        <Row label="Grid"><Num value={s.contact.cols} min={1} max={12} def={4} unit="cols" onChange={(n) => m((x) => { x.contact.cols = n; })} /><Num value={s.contact.rows} min={1} max={12} def={4} unit="rows" onChange={(n) => m((x) => { x.contact.rows = n; })} /></Row>
        <Row label="Sheet Width"><Num value={s.contact.width} min={480} max={7680} step={10} def={1920} unit="px" onChange={(n) => m((x) => { x.contact.width = n; })} /></Row>
        <Row label="Timestamps"><Switch on={s.contact.timestamps} onChange={(on) => m((x) => { x.contact.timestamps = on; })} /></Row>
        <Row label="Format"><Segmented full value={s.contact.format} options={[['jpg', 'JPEG'], ['png', 'PNG']]} onChange={(f) => m((x) => { x.contact.format = f; })} /></Row>
      </Group>
    );
    case 'hls': case 'dash': return (
      <Group title={s.tool === 'hls' ? 'HLS Packager' : 'DASH Packager'}>
        <Row label="Segment"><Num slider value={s.stream.segment} min={1} max={12} step={0.5} def={6} unit="s" onChange={(n) => m((x) => { x.stream.segment = n; })} /></Row>
        {s.tool === 'hls' && <Row label="Segments"><Segmented full value={s.stream.hlsType} options={[['mpegts', 'MPEG-TS (.ts)'], ['fmp4', 'fMP4 (.m4s)']]} onChange={(t) => m((x) => { x.stream.hlsType = t; })} /></Row>}
        <div className="ladder" style={{ color: 'var(--t3)', fontSize: 10.5, marginTop: 4 }}><span /><span>Height</span><span>Video</span><span>Audio</span></div>
        {s.stream.ladder.map((r, i) => (
          <div className="ladder" key={i} style={{ opacity: r.on ? 1 : 0.45 }}>
            <Switch on={r.on} onChange={(on) => m((x) => { x.stream.ladder[i].on = on; })} />
            <Num value={r.height} min={144} max={4320} step={2} unit="p" onChange={(n) => m((x) => { x.stream.ladder[i].height = n; })} />
            <Num value={r.videoK} min={100} max={80000} step={50} unit="k" onChange={(n) => m((x) => { x.stream.ladder[i].videoK = n; })} />
            <Num value={r.audioK} min={32} max={512} step={16} unit="k" onChange={(n) => m((x) => { x.stream.ladder[i].audioK = n; })} />
          </div>
        ))}
        <div style={{ padding: '6px 12px 0', display: 'flex', gap: 6 }}>
          <button className="btn sm" onClick={() => m((x) => { x.stream.ladder.push({ height: 240, videoK: 400, audioK: 64, on: true }); })}><Icon n="plus" />Rendition</button>
          {s.stream.ladder.length > 1 && <button className="btn sm ghost" onClick={() => m((x) => { x.stream.ladder.pop(); })}>Remove last</button>}
        </div>
        <div className="hint" style={{ paddingLeft: 12, paddingTop: 6 }}>Writes {s.tool === 'hls' ? 'master.m3u8 with one playlist per rendition' : 'manifest.mpd with segment templates'} into a new folder. Keyframes are locked to the segment length.</div>
      </Group>
    );
    case 'split': return (
      <Group title="Split">
        <div style={{ padding: '2px 12px 6px' }}><Segmented full value={s.split.mode} options={[['duration', 'Every N sec'], ['count', 'Equal parts'], ['chapters', 'Chapters'], ['markers', 'Markers']]} onChange={(k) => m((x) => { x.split.mode = k; })} /></div>
        {s.split.mode === 'duration' && <Row label="Chunk Length"><Num value={s.split.seconds} min={1} max={86400} def={60} unit="s" onChange={(n) => m((x) => { x.split.seconds = n; })} /></Row>}
        {s.split.mode === 'count' && <Row label="Parts"><Num value={s.split.count} min={2} max={500} def={4} onChange={(n) => m((x) => { x.split.count = n; })} /></Row>}
        {s.split.mode === 'chapters' && <div className="hint" style={{ paddingLeft: 12 }}>{media.info?.chapters.length ?? 0} chapters in the source. Each becomes its own file, named after the chapter.</div>}
        {s.split.mode === 'markers' && <div className="hint" style={{ paddingLeft: 12 }}>{s.markers.filter((k) => k.kind === 'split').length} split markers. Press <span className="kbd">B</span> at the playhead to add one.</div>}
        <div className="hint" style={{ paddingLeft: 12 }}>Lossless: streams are copied and cut on keyframes.</div>
      </Group>
    );
    case 'concat': {
      const list = s.concat.inputs; const mv = (i: number, j: number) => m((x) => { const a = x.concat.inputs; [a[i], a[j]] = [a[j], a[i]]; });
      const rest = medias.filter((x) => x.status === 'ready' && !list.includes(x.path));
      return (
        <Group title="Concatenate">
          <div style={{ padding: '2px 12px 6px' }}><Segmented full value={s.concat.mode} options={[['demuxer', 'Lossless Join'], ['filter', 'Re-encode Join']]} onChange={(k) => m((x) => { x.concat.mode = k; })} /></div>
          <div className="hint" style={{ paddingLeft: 12 }}>{s.concat.mode === 'demuxer' ? 'concat demuxer: instant, requires clips with identical codecs and resolution.' : 'concat filter: conforms every clip to the first clip\'s size and frame rate, then encodes with the Video and Audio settings.'}</div>
          {list.map((p, i) => (
            <div className="trk" key={p} style={{ gridTemplateColumns: '18px 1fr auto' }}>
              <span className="num" style={{ color: 'var(--t3)' }}>{i + 1}</span><span className="info" title={p} style={{ color: 'var(--t1)' }}>{p.split(/[\\/]/).pop()}</span>
              <span style={{ display: 'flex', gap: 2 }}>
                <button className="btn sm icon ghost" disabled={i === 0} onClick={() => mv(i, i - 1)}><Icon n="up" /></button><button className="btn sm icon ghost" disabled={i === list.length - 1} onClick={() => mv(i, i + 1)}><Icon n="down" /></button>
                <button className="btn sm icon ghost danger" onClick={() => m((x) => { x.concat.inputs = x.concat.inputs.filter((y) => y !== p); })}><Icon n="x" /></button>
              </span>
            </div>
          ))}
          {rest.length > 0 && <div style={{ padding: '6px 12px 0', display: 'flex', gap: 6, flexWrap: 'wrap' }}>{rest.map((r) => <button key={r.id} className="btn sm" onClick={() => m((x) => { x.concat.inputs.push(r.path); })}><Icon n="plus" />{r.name}</button>)}</div>}
          {list.length < 2 && !rest.length && <div className="hint" style={{ paddingLeft: 12 }}>Add more clips to the media bin, then order them here.</div>}
        </Group>
      );
    }
    case 'extractAudio': return <Group title="Extract Audio"><div className="hint" style={{ paddingLeft: 12 }}>One file per enabled audio track (see Tracks). With Stream Copy on the Audio tab, tracks are written bit-for-bit in a container that fits their codec.</div></Group>;
    default: return null;
  }
}

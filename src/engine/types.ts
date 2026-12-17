// Shared data model. Everything the UI edits lives in `Settings`; everything
// ffprobe reports lives in `MediaInfo`. The engine is a pure function of both.

export type Tool =
  | 'transcode' | 'gif' | 'webp' | 'frame' | 'sequence' | 'contact'
  | 'hls' | 'dash' | 'extractAudio' | 'concat' | 'split';

export type VCodec =
  | 'copy' | 'libx264' | 'h264_videotoolbox' | 'libx265' | 'hevc_videotoolbox'
  | 'prores_ks' | 'prores_videotoolbox' | 'libsvtav1' | 'libvpx-vp9';

export type ACodec =
  | 'copy' | 'aac' | 'alac' | 'libmp3lame' | 'libopus' | 'flac'
  | 'pcm_s16le' | 'pcm_s24le' | 'pcm_f32le' | 'ac3' | 'eac3';

export type Container =
  | 'mp4' | 'mov' | 'mkv' | 'webm' | 'avi' | 'ts' | 'mxf'
  | 'mp3' | 'm4a' | 'wav' | 'flac' | 'ogg';

export type RateMode = 'crf' | 'bitrate' | 'cbr' | '2pass' | 'size';
export type StreamType = 'video' | 'audio' | 'subtitle' | 'attachment' | 'data';

export interface StreamInfo {
  index: number;
  type: StreamType;
  typeIndex: number;
  codec: string;
  codecLong: string;
  profile: string;
  level: string;
  width: number;
  height: number;
  sar: string;
  dar: string;
  pixFmt: string;
  bitDepth: number;
  hasAlpha: boolean;
  colorSpace: string;
  colorPrimaries: string;
  colorTransfer: string;
  colorRange: string;
  fieldOrder: string;
  hdr: 'HDR10' | 'HLG' | 'Dolby Vision' | null;
  fps: number;
  fpsStr: string;
  avgFps: number;
  vfr: boolean;
  rotation: number;
  bitrate: number;
  duration: number;
  frames: number;
  sampleRate: number;
  channels: number;
  channelLayout: string;
  sampleFmt: string;
  language: string;
  title: string;
  isDefault: boolean;
  isForced: boolean;
  attachedPic: boolean;
  tags: Record<string, string>;
}

export interface Chapter { start: number; end: number; title: string }

export interface MediaInfo {
  path: string;
  name: string;
  formatName: string;
  formatLong: string;
  duration: number;
  size: number;
  bitrate: number;
  startTime: number;
  tags: Record<string, string>;
  streams: StreamInfo[];
  chapters: Chapter[];
}

export type FilterType =
  | 'scale' | 'crop' | 'pad' | 'rotate' | 'flip'
  | 'eq' | 'temperature' | 'lut3d' | 'tonemap' | 'deinterlace' | 'denoise' | 'sharpen'
  | 'watermark' | 'subtitles' | 'timecode';

export interface FilterItem {
  id: string;
  type: FilterType;
  enabled: boolean;
  p: Record<string, any>;
}

export interface TrackSel {
  /** `${type}:${typeIndex}` in the source, e.g. "a:1" */
  key: string;
  type: StreamType;
  typeIndex: number;
  enabled: boolean;
  language: string;
  title: string;
  isDefault: boolean;
  isForced: boolean;
}

export interface ExternalTrack {
  id: string;
  path: string;
  type: 'audio' | 'subtitle';
  language: string;
  title: string;
  isDefault: boolean;
  isForced: boolean;
}

export interface Marker { id: string; time: number; kind: 'split' | 'chapter'; title: string }

export interface VideoSettings {
  codec: VCodec;
  rateMode: RateMode;
  crf: number;
  vtQuality: number;
  bitrateK: number;
  maxrateK: number;
  bufsizeK: number;
  targetMB: number;
  preset: string;
  tune: string;
  pixFmt: string;
  profile: string;
  level: string;
  gop: number;
  fps: string;
  cfr: boolean;
  hvc1: boolean;
  proresProfile: number;
  alpha: boolean;
  hwDecode: boolean;
}

export interface AudioSettings {
  codec: ACodec;
  bitrateK: number;
  sampleRate: string;
  channels: 'source' | 'mono' | 'stereo' | '5.1' | 'center';
  disabled: boolean;
  loudness: 'off' | 'loudnorm' | 'dynaudnorm';
  lufs: number;
  truePeak: number;
  lra: number;
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
  highpass: number;
  lowpass: number;
  silenceTrim: boolean;
  silenceDb: number;
}

export interface Settings {
  tool: Tool;
  container: Container;
  video: VideoSettings;
  audio: AudioSettings;
  trim: { enabled: boolean; in: number; out: number; mode: 'keyframe' | 'accurate' };
  markers: Marker[];
  speed: number;
  reverse: boolean;
  interpolate: { enabled: boolean; fps: number };
  filters: FilterItem[];
  tracks: TrackSel[];
  externals: ExternalTrack[];
  meta: {
    title: string; artist: string; copyright: string; comment: string; creationTime: string;
    strip: boolean; fixTimestamps: boolean; writeChapters: boolean; faststart: boolean;
  };
  output: { dir: string; name: string; overwrite: boolean };
  gif: { fps: number; width: number; loop: number; dither: string; bayerScale: number; statsMode: string };
  webp: { fps: number; width: number; loop: number; quality: number; lossless: boolean };
  frame: { format: 'png' | 'tiff' | 'jpg'; time: number };
  sequence: { format: 'png' | 'tiff' | 'jpg'; fps: number };
  contact: { cols: number; rows: number; width: number; timestamps: boolean; format: 'jpg' | 'png' };
  stream: { segment: number; hlsType: 'mpegts' | 'fmp4'; ladder: { height: number; videoK: number; audioK: number; on: boolean }[] };
  split: { mode: 'duration' | 'count' | 'chapters' | 'markers'; seconds: number; count: number };
  concat: { mode: 'demuxer' | 'filter'; inputs: string[] };
  extraArgs: string;
}

export interface Caps { encoders: string[]; filters: string[]; version: string }

export interface Ctx {
  /** Primary input path */
  input: string;
  media: MediaInfo | null;
  /** Probe results for other files (concat inputs), keyed by path */
  others?: Record<string, MediaInfo>;
  ffmpeg?: string;
  tmpDir?: string;
  nullDevice?: string;
  /** Font file passed to drawtext when the build has no fontconfig default */
  fontFile?: string;
  caps?: Caps | null;
  /** Unique id used for temp file names (pass logs, lists) */
  jobId?: string;
}

export interface Warning { level: 'info' | 'warn' | 'error'; code: string; message: string }

export interface Step {
  label: string;
  args: string[];
  /** Text files that must exist before the step runs (concat lists, ffmetadata) */
  files?: { path: string; content: string }[];
  mkdirs?: string[];
  /** Working directory, when the step writes relative side files (x265 pass stats) */
  cwd?: string;
  /** Expected output duration in seconds, for progress */
  duration?: number;
}

export interface Plan {
  steps: Step[];
  warnings: Warning[];
  outputs: string[];
  badges: string[];
  effective: { vcodec: VCodec | 'none'; acodec: ACodec | 'none'; trim: 'none' | 'keyframe' | 'accurate' };
  dims: { w: number; h: number } | null;
}

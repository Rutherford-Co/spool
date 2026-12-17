// Path, time and escaping helpers. No Node imports: the engine runs in the renderer.

export const sep = (p: string) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');
export function dirname(p: string): string {
  const s = sep(p); const i = p.lastIndexOf(s);
  return i <= 0 ? (i === 0 ? s : '.') : p.slice(0, i);
}
export function basename(p: string, ext?: string): string {
  const s = sep(p); let b = p.slice(p.lastIndexOf(s) + 1);
  if (ext && b.toLowerCase().endsWith(ext.toLowerCase())) b = b.slice(0, -ext.length);
  return b;
}
export function extname(p: string): string {
  const b = basename(p); const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i);
}
export function join(...parts: string[]): string {
  const s = parts.some((p) => sep(p) === '\\') ? '\\' : '/';
  return parts.filter(Boolean).map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') || s : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(s);
}
export const stem = (p: string) => basename(p, extname(p));

/** Seconds as the shortest exact decimal ffmpeg accepts (millisecond precision). */
export function sec(t: number): string {
  const v = Math.max(0, Math.round(t * 1000) / 1000);
  return String(v);
}
export function num(v: number, digits = 3): string {
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}

/** HH:MM:SS:FF timecode (non-drop). */
export function timecode(t: number, fps: number): string {
  const f = fps > 0 ? fps : 30;
  const nom = Math.round(f);
  const total = Math.max(0, Math.floor(t * f + 1e-3));
  const ff = total % nom; const s = Math.floor(total / nom);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`;
}
export function clock(t: number, ms = false): string {
  if (!isFinite(t) || t < 0) t = 0;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const s = Math.floor(t);
  const base = `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
  return ms ? `${base}.${p(Math.round((t - s) * 1000) % 1000, 3)}` : base;
}
/** Parses "90", "1:30", "00:01:30.5" or "00:01:30:12" (frames need fps). */
export function parseTime(str: string, fps = 30): number | null {
  const s = str.trim(); if (!s) return null;
  const parts = s.split(':');
  if (parts.some((x) => x === '' || isNaN(Number(x)))) return null;
  const n = parts.map(Number);
  if (n.length === 1) return n[0];
  if (n.length === 2) return n[0] * 60 + n[1];
  if (n.length === 3) return n[0] * 3600 + n[1] * 60 + n[2];
  if (n.length === 4) return n[0] * 3600 + n[1] * 60 + n[2] + n[3] / (fps || 30);
  return null;
}
export function bytes(n: number): string {
  if (!isFinite(n) || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n;
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
  return `${v.toFixed(i === 0 ? 0 : v >= 100 ? 0 : 1)} ${u[i]}`;
}
export function bitrate(bps: number): string {
  if (!bps || !isFinite(bps)) return '—';
  return bps >= 1e6 ? `${(bps / 1e6).toFixed(2)} Mb/s` : `${Math.round(bps / 1000)} kb/s`;
}

/** Escapes a value for use inside a filter option (two levels: option, then graph). */
export function fval(value: string): string {
  const level1 = value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return level1.replace(/([\\',;\[\]])/g, '\\$1');
}

// ---------- shell ----------
export function shq(arg: string): string {
  if (arg === '') return "''";
  if (/^[A-Za-z0-9_\-+=:.,/@%^]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** POSIX-style tokenizer: quotes, backslash escapes, line continuations. */
export function tokenize(cmd: string): string[] {
  const out: string[] = []; let cur = ''; let has = false; let i = 0;
  const s = cmd.replace(/\\\r?\n/g, ' ');
  while (i < s.length) {
    const c = s[i];
    if (c === "'") {
      const j = s.indexOf("'", i + 1); const end = j < 0 ? s.length : j;
      cur += s.slice(i + 1, end); has = true; i = end + 1;
    } else if (c === '"') {
      i++; has = true;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length && '"\\$`'.includes(s[i + 1])) { cur += s[i + 1]; i += 2; } else cur += s[i++];
      }
      i++;
    } else if (c === '\\' && i + 1 < s.length) { cur += s[i + 1]; has = true; i += 2; }
    else if (/\s/.test(c)) { if (has || cur) out.push(cur); cur = ''; has = false; i++; }
    else { cur += c; i++; }
  }
  if (has || cur) out.push(cur);
  return out;
}

/** Flags that take no value. Everything else beginning with "-<letter>" takes one. */
export const BOOL_FLAGS = new Set([
  '-hide_banner', '-y', '-n', '-an', '-vn', '-sn', '-dn', '-nostats', '-nostdin', '-shortest',
  '-copyts', '-stats', '-bitexact', '-accurate_seek', '-noaccurate_seek', '-re', '-autorotate', '-noautorotate',
]);
export const isFlag = (t: string) => /^-[A-Za-z]/.test(t);

export interface ArgGroup { flag: string | null; value: string | null }
export function groupArgs(args: string[]): ArgGroup[] {
  const g: ArgGroup[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (isFlag(a)) {
      if (BOOL_FLAGS.has(a) || i + 1 >= args.length) g.push({ flag: a, value: null });
      else g.push({ flag: a, value: args[++i] });
    } else g.push({ flag: null, value: a });
  }
  return g;
}

/** One shell command, one option per line. */
export function formatCommand(bin: string, args: string[]): string {
  const lines = groupArgs(args).map((g) => (g.flag ? (g.value === null ? g.flag : `${g.flag} ${shq(g.value)}`) : shq(g.value!)));
  return [shq(bin), ...lines].join(' \\\n  ');
}
export function oneLine(bin: string, args: string[]): string {
  return [bin, ...args].map(shq).join(' ');
}
let uidN = 0;
export const uid = (p = 'id') => `${p}_${Date.now().toString(36)}${(uidN++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** What sits behind a door. */
export type DoorContent =
  | { kind: "image"; url: string }
  | {
      kind: "video";
      /** 11-character YouTube video id */
      id: string;
      /** Start offset in seconds (from ?t= / ?start=), if any */
      start?: number;
      /** true for /shorts/ links, which are 9:16 portrait */
      vertical: boolean;
    };

/** Parsed contents of doors.txt */
export interface CalendarConfig {
  title: string;
  year: number;
  /**
   * Local date door 1 unlocks (from "start=YYYY-MM-DD"); door N unlocks N-1 days later.
   * Unset means December 1 of `year`.
   */
  start?: { year: number; month: number; day: number };
  /** Whether the /root superuser route is allowed (default true). */
  superuser: boolean;
  /** day (1–24) -> image or YouTube video */
  doors: Map<number, DoorContent>;
}

export const DAYS = 24;

/**
 * Parse the plain-text config.
 *   - blank lines and lines starting with # are ignored
 *   - "key=value" (also accepts "key: value")
 *   - numeric keys 1–24 are a YouTube link or an image URL; "title", "year", "start", "superuser" are settings
 */
export function parseConfig(text: string): CalendarConfig {
  const config: CalendarConfig = {
    title: "Advent Calendar",
    year: new Date().getFullYear(),
    superuser: true,
    doors: new Map(),
  };

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;

    // Split on the first "=" or ":" — URLs contain ":" too, so the key must come first.
    const match = line.match(/^([^=:]+?)\s*[=:]\s*(.+)$/);
    if (!match) {
      console.warn(`doors.txt line ${i + 1} ignored: "${line}"`);
      return;
    }
    const key = match[1].trim().toLowerCase();
    const value = match[2].trim();

    if (key === "title") {
      config.title = value;
    } else if (key === "year") {
      const y = Number(value);
      if (Number.isInteger(y)) config.year = y;
    } else if (key === "start") {
      const start = parseLocalDate(value);
      if (start) config.start = start;
      else console.warn(`doors.txt line ${i + 1}: start must look like 2026-11-30`);
    } else if (key === "superuser") {
      config.superuser = !/^(false|off|no|0)$/i.test(value);
    } else if (/^\d+$/.test(key)) {
      const day = Number(key);
      const content = parseDoorValue(value);
      if (day >= 1 && day <= DAYS && content) {
        config.doors.set(day, content);
      } else {
        console.warn(`doors.txt line ${i + 1}: invalid day, YouTube link or URL`);
      }
    }
  });

  return config;
}

/** "2026-11-30" -> { year: 2026, month: 10, day: 30 } (month is 0-based, like Date). */
function parseLocalDate(value: string): CalendarConfig["start"] | null {
  const m = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const d = new Date(year, month, day);
  // Reject impossible dates such as 2026-02-31 that Date would roll over.
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) return null;
  return { year, month, day };
}

function parseDoorValue(value: string): DoorContent | null {
  const video = parseYouTube(value);
  if (video) return video;
  return isHttpUrl(value) ? { kind: "image", url: value } : null;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Accepts the usual YouTube link shapes:
 *   https://www.youtube.com/watch?v=ID[&t=90s]
 *   https://youtu.be/ID[?t=90]
 *   https://www.youtube.com/shorts/ID
 *   https://www.youtube.com/embed/ID[?start=90]
 *   https://www.youtube.com/live/ID
 *   https://m.youtube.com/..., https://music.youtube.com/..., youtube-nocookie.com/embed/ID
 */
export function parseYouTube(value: string): DoorContent | null {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  let id: string | null = null;
  let vertical = false;

  if (host === "youtu.be") {
    id = parts[0] ?? null;
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["embed", "shorts", "live", "v"].includes(parts[0])) {
      id = parts[1] ?? null;
      vertical = parts[0] === "shorts";
    }
  } else {
    return null;
  }

  if (!id || !YT_ID.test(id)) return null;
  const start = parseStart(u.searchParams.get("t") ?? u.searchParams.get("start"));
  return { kind: "video", id, start, vertical };
}

/** "90", "90s", "1m30s", "1h2m3s" -> seconds */
function parseStart(t: string | null): number | undefined {
  if (!t) return undefined;
  if (/^\d+s?$/.test(t)) return parseInt(t, 10);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !t) return undefined;
  const secs = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return secs > 0 ? secs : undefined;
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value, window.location.href);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export class ConfigNotFoundError extends Error {
  constructor(readonly path: string, readonly status: number) {
    super(`Could not load ${path} (${status})`);
  }
}

export async function loadConfig(path = "doors.txt"): Promise<CalendarConfig> {
  // no-cache so edits to the config file show up without a hard refresh
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new ConfigNotFoundError(path, res.status);
  return parseConfig(await res.text());
}

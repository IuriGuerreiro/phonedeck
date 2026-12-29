// Times in and out. The app stores UTC; people and assistants talk in this PC's local time.

/** Parses the app's timestamps. SQLite's datetime('now') has no zone marker but is UTC. */
export function parseTime(s: string): Date {
  return new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? s.replace(" ", "T") + "Z" : s);
}

/** "2026-12-30T09:00:00+01:00" in this PC's zone. */
export function local(time: Date | string): string {
  const d = typeof time === "string" ? parseTime(time) : time;
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, "0");
  const offset = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    + `${offset < 0 ? "-" : "+"}${pad(offset / 60)}:${pad(offset % 60)}`;
}

export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

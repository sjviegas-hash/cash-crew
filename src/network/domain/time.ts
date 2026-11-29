/** Calendar dates are Europe/London dates (YYYY-MM-DD); instants are ISO-8601 UTC strings. */
export type ISODate = string;
export type Instant = string;

export const TIME_ZONE = "Europe/London";

/** England & Wales bank holidays around the demo window. */
const BANK_HOLIDAYS = new Set(["2026-12-25", "2026-12-28", "2027-01-01"]);
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function utcMs(date: ISODate): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function isISODate(value: unknown): value is ISODate {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  return new Date(utcMs(value)).toISOString().slice(0, 10) === value;
}

export function isInstant(value: unknown): value is Instant {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

export const addDays = (date: ISODate, days: number): ISODate => new Date(utcMs(date) + days * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: ISODate, to: ISODate): number => Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
/** 0 = Sunday … 6 = Saturday */
export const weekday = (date: ISODate): number => new Date(utcMs(date)).getUTCDay();
export const isWorkingDay = (date: ISODate): boolean => weekday(date) % 6 !== 0 && !BANK_HOLIDAYS.has(date);
export const dayName = (date: ISODate): string => DAY_LONG[weekday(date)];

export function addWorkingDays(date: ISODate, n: number): ISODate {
  let current = date;
  for (let left = Math.abs(n); left > 0; ) {
    current = addDays(current, Math.sign(n));
    if (isWorkingDay(current)) left -= 1;
  }
  return current;
}

const londonFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function londonFields(ms: number) {
  const f = Object.fromEntries(londonFormat.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { date: `${f.year}-${f.month}-${f.day}`, time: `${f.hour}:${f.minute}` };
}

const normalise = (ms: number): Instant => new Date(ms).toISOString().replace(".000Z", "Z");

/** London wall-clock date + "HH:MM" to a UTC instant (GMT or BST). */
export function londonInstant(date: ISODate, time: string): Instant {
  const [hh, mm] = time.split(":").map(Number);
  const guess = utcMs(date) + (hh * 60 + mm) * 60_000;
  for (const offsetHours of [0, 1, -1]) {
    const candidate = guess - offsetHours * 3_600_000;
    const f = londonFields(candidate);
    if (f.date === date && f.time === time) return normalise(candidate);
  }
  return normalise(guess);
}

export const londonDate = (instant: Instant): ISODate => londonFields(Date.parse(instant)).date;
export const londonTime = (instant: Instant): string => londonFields(Date.parse(instant)).time;
/** "2026-12-04T09:30" — the format the Today screen accepts as ?at= */
export const londonClock = (instant: Instant): string => `${londonDate(instant)}T${londonTime(instant)}`;

export const isBefore = (a: Instant, b: Instant): boolean => Date.parse(a) < Date.parse(b);
export const isAfter = (a: Instant, b: Instant): boolean => Date.parse(a) > Date.parse(b);
export const maxInstant = (...xs: Instant[]): Instant => xs.reduce((a, b) => (isAfter(b, a) ? b : a));
export const addMinutes = (instant: Instant, minutes: number): Instant => normalise(Date.parse(instant) + minutes * 60_000);

/** "Fri 4 Dec" */
export function formatDay(date: ISODate): string {
  const [, , m, d] = DATE_RE.exec(date)!.map(Number);
  return `${DAY_SHORT[weekday(date)]} ${d} ${MONTHS[m - 1]}`;
}

/** "Fri 4 Dec, 12:00" in London time */
export const formatInstant = (instant: Instant): string => `${formatDay(londonDate(instant))}, ${londonTime(instant)}`;

/** "GMT" or "BST" for the instant */
export const zoneLabel = (instant: Instant): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, timeZoneName: "short" }).formatToParts(new Date(instant)).find((p) => p.type === "timeZoneName")?.value ?? "UK";

/** "3h 55m left" / "passed 5m ago" relative to the demo clock. */
export function formatCountdown(deadline: Instant, now: Instant): string {
  const diff = Date.parse(deadline) - Date.parse(now);
  const mins = Math.round(Math.abs(diff) / 60_000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const span = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${mins % 60}m` : `${mins}m`;
  return diff >= 0 ? `${span} left` : `passed ${span} ago`;
}

/** Parse "2026-12-04T12:05" (London wall clock) or an ISO instant. */
export function parseClock(value: unknown): Instant | null {
  if (typeof value !== "string") return null;
  const local = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value);
  if (local && isISODate(local[1])) return londonInstant(local[1], local[2]);
  return isInstant(value) ? normalise(Date.parse(value)) : null;
}

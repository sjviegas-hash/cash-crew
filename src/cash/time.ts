/** Calendar dates are Europe/London dates as YYYY-MM-DD; instants are ISO-8601 UTC strings. */
export type ISODate = string;
export type Instant = string;
export type HHMM = string;

export const TIME_ZONE = "Europe/London";

/** England & Wales bank holidays around the demo window. */
const BANK_HOLIDAYS = new Set(["2026-12-25", "2026-12-28", "2027-01-01"]);

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(date: ISODate): [number, number, number] {
  const match = DATE_RE.exec(date);
  if (!match) throw new Error(`Invalid date: ${date}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isISODate(value: unknown): value is ISODate {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = parts(value);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

export function isInstant(value: unknown): value is Instant {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function toUTCms(date: ISODate): number {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d);
}

function fromUTCms(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromUTCms(toUTCms(date) + days * 86_400_000);
}

export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((toUTCms(to) - toUTCms(from)) / 86_400_000);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(date: ISODate): number {
  return new Date(toUTCms(date)).getUTCDay();
}

export function isWorkingDay(date: ISODate): boolean {
  const day = weekday(date);
  return day !== 0 && day !== 6 && !BANK_HOLIDAYS.has(date);
}

/** Step over weekends and bank holidays; negative n walks backwards. */
export function addWorkingDays(date: ISODate, n: number): ISODate {
  let current = date;
  let remaining = Math.abs(n);
  const step = n < 0 ? -1 : 1;
  while (remaining > 0) {
    current = addDays(current, step);
    if (isWorkingDay(current)) remaining -= 1;
  }
  return current;
}

export function previousWorkingDay(date: ISODate): ISODate {
  return addWorkingDays(date, -1);
}

export function dateRange(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function maxDate(...dates: ISODate[]): ISODate {
  return dates.reduce((a, b) => (a > b ? a : b));
}

const londonParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function londonFields(ms: number) {
  const fields = Object.fromEntries(londonParts.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return {
    date: `${fields.year}-${fields.month}-${fields.day}`,
    time: `${fields.hour}:${fields.minute}`,
    asUTC: Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day), Number(fields.hour), Number(fields.minute)),
  };
}

function offsetMs(ms: number): number {
  return londonFields(ms).asUTC - Math.floor(ms / 60_000) * 60_000;
}

function normalise(ms: number): Instant {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

/** London wall-clock date + time to a UTC instant (handles GMT/BST). */
export function londonInstant(date: ISODate, time: HHMM): Instant {
  const [y, m, d] = parts(date);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let utc = guess - offsetMs(guess);
  const check = guess - offsetMs(utc);
  if (check !== utc) utc = check;
  return normalise(utc);
}

export function londonDate(instant: Instant): ISODate {
  return londonFields(Date.parse(instant)).date;
}

export function londonTime(instant: Instant): HHMM {
  return londonFields(Date.parse(instant)).time;
}

export function isBefore(a: Instant, b: Instant): boolean {
  return Date.parse(a) < Date.parse(b);
}

export function isAfter(a: Instant, b: Instant): boolean {
  return Date.parse(a) > Date.parse(b);
}

export function sameInstant(a: Instant, b: Instant): boolean {
  return Date.parse(a) === Date.parse(b);
}

/** "Fri 4 Dec" */
export function formatDay(date: ISODate): string {
  const [, m, d] = parts(date);
  return `${DAY_NAMES[weekday(date)]} ${d} ${MONTHS[m - 1]}`;
}

export function dayName(date: ISODate): string {
  return DAY_LONG[weekday(date)];
}

/** 0 = Sunday … 6 = Saturday */
export function weekdayName(day: number): string {
  return DAY_LONG[day];
}

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Friday, 4 December" */
export function formatLongDate(date: ISODate): string {
  const [, m, d] = parts(date);
  return `${DAY_LONG[weekday(date)]}, ${d} ${MONTHS_LONG[m - 1]}`;
}

/** Deadline relative to the demo clock: "noon today", "15:00 Monday", "Wed 16 Dec, 17:00". */
export function formatDeadline(deadline: Instant, now: Instant): string {
  const date = londonDate(deadline);
  const time = londonTime(deadline);
  const clock = time === "12:00" ? "noon" : time;
  const days = daysBetween(londonDate(now), date);
  if (days === 0) return `${clock} today`;
  if (days === 1) return `${clock} tomorrow`;
  if (days > 1 && days < 7) return `${clock} ${DAY_LONG[weekday(date)]}`;
  return `${formatDay(date)}, ${time}`;
}

/** "today", "Tuesday" or "Friday" within the coming week, otherwise "Fri 18 Dec". */
export function relativeDay(date: ISODate, from: ISODate): string {
  const days = daysBetween(from, date);
  if (days === 0) return "today";
  return days > 0 && days <= 7 ? DAY_LONG[weekday(date)] : formatDay(date);
}

/** "Fri 4 Dec, 12:00" in London time */
export function formatInstant(instant: Instant): string {
  return `${formatDay(londonDate(instant))}, ${londonTime(instant)}`;
}

/** "4h 0m left" / "closed 1m ago" relative to the demo clock. */
export function formatCountdown(deadline: Instant, now: Instant): string {
  const diff = Date.parse(deadline) - Date.parse(now);
  const mins = Math.round(Math.abs(diff) / 60_000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const minutes = mins % 60;
  const span = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
  return diff >= 0 ? `${span} left` : `passed ${span} ago`;
}

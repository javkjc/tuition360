export const timezoneOptions = [
  { value: "Asia/Singapore", label: "GMT+8 · Singapore", shortLabel: "GMT+8 Singapore" },
  { value: "UTC", label: "GMT+0 · UTC", shortLabel: "GMT+0 UTC" },
  { value: "Asia/Tokyo", label: "GMT+9 · Tokyo", shortLabel: "GMT+9 Tokyo" },
  { value: "Australia/Sydney", label: "GMT+10 · Sydney", shortLabel: "GMT+10 Sydney" },
] as const;

export type TimezoneId = (typeof timezoneOptions)[number]["value"];

export const TIMEZONE_STORAGE_KEY = "edutrack-timezone";
export const TIMEZONE_CHANGE_EVENT = "edutrack-timezone-change";

const getDashboardClock = () => new Date();

export function isTimezoneId(value: string): value is TimezoneId {
  return timezoneOptions.some((option) => option.value === value);
}

export function getStoredTimezone(): TimezoneId {
  if (typeof window === "undefined") return "Asia/Singapore";
  const storedTimezone = window.localStorage.getItem(TIMEZONE_STORAGE_KEY);
  return storedTimezone && isTimezoneId(storedTimezone) ? storedTimezone : "Asia/Singapore";
}

export function getServerTimezone(): TimezoneId {
  return "Asia/Singapore";
}

export function subscribeToTimezone(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(TIMEZONE_CHANGE_EVENT, onStoreChange);
  return () => window.removeEventListener(TIMEZONE_CHANGE_EVENT, onStoreChange);
}

function getTimezoneClockParts(timezone: TimezoneId, date: Date) {
  const parts = new Intl.DateTimeFormat("en-SG", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: timezone }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)])) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
}

function getTimezoneOffsetMilliseconds(timezone: TimezoneId, date: Date) {
  const parts = getTimezoneClockParts(timezone, date);
  const roundedTimestamp = Math.trunc(date.getTime() / 1000) * 1000;
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - roundedTimestamp;
}

export function getMillisecondsToTimezoneMidnight(timezone: TimezoneId, now = new Date()) {
  const parts = getTimezoneClockParts(timezone, now);
  const nextMidnightGuess = Date.UTC(parts.year, parts.month - 1, parts.day + 1);
  const nextMidnight = nextMidnightGuess - getTimezoneOffsetMilliseconds(timezone, new Date(nextMidnightGuess));
  return Math.max(1_000, nextMidnight - now.getTime() + 1_000);
}

export function subscribeToDashboardClock(timezone: TimezoneId, onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  let timeout = window.setTimeout(function refreshClock() {
    onStoreChange();
    timeout = window.setTimeout(refreshClock, getMillisecondsToTimezoneMidnight(timezone));
  }, getMillisecondsToTimezoneMidnight(timezone));
  return () => window.clearTimeout(timeout);
}

export function saveTimezone(timezone: TimezoneId) {
  window.localStorage.setItem(TIMEZONE_STORAGE_KEY, timezone);
  window.dispatchEvent(new Event(TIMEZONE_CHANGE_EVENT));
}

export function getTimezoneOption(timezone: TimezoneId) {
  return timezoneOptions.find((option) => option.value === timezone) ?? timezoneOptions[0];
}

export function formatDashboardShortDate(timezone: TimezoneId) {
  return new Intl.DateTimeFormat("en-SG", { day: "numeric", month: "short", timeZone: timezone }).format(getDashboardClock());
}

export function formatDashboardEyebrow(timezone: TimezoneId) {
  return new Intl.DateTimeFormat("en-SG", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: timezone }).format(getDashboardClock());
}

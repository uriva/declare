export type SnoozePresetId =
  | "later_today"
  | "tomorrow"
  | "in_3_days"
  | "next_week";

export interface SnoozePreset {
  id: SnoozePresetId;
  label: string;
  at: number;
  timeLabel: string;
}

const DEFAULT_MORNING_HOUR = 9;
const LATER_TODAY_CUTOFF_HOUR = 21;
const LATER_TODAY_LATEST_HOUR = 23;

const atLocalMorning = (base: Date, addDays: number): Date =>
  new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + addDays,
    DEFAULT_MORNING_HOUR,
    0,
    0,
    0,
  );

const computeLaterToday = (now: Date): Date | null => {
  if (now.getHours() >= LATER_TODAY_CUTOFF_HOUR) return null;

  const target = new Date(now.getTime() + 3 * 3600_000);
  const mins = target.getMinutes();
  const roundedMins = mins === 0 ? 0 : mins <= 30 ? 30 : 60;
  target.setMinutes(roundedMins, 0, 0);

  const latestToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    LATER_TODAY_LATEST_HOUR,
    0,
    0,
    0,
  );

  const clamped = target.getTime() > latestToday.getTime() ? latestToday : target;
  if (clamped.getTime() <= now.getTime() + 30 * 60_000) return null;
  return clamped;
};

export const formatSnoozePresetTime = (
  ms: number,
  nowMs = Date.now(),
): string => {
  const date = new Date(ms);
  const now = new Date(nowMs);
  const sameYear = date.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const time = date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  if (sameDay) return time;

  const day = date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `${day}, ${time}`;
};

export const formatSnoozeUntil = (
  ms: number,
  nowMs = Date.now(),
): string => {
  const date = new Date(ms);
  const now = new Date(nowMs);
  const sameYear = date.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const time = date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  if (sameDay) return `today, ${time}`;

  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  const isTomorrow =
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate();
  if (isTomorrow) return `tomorrow, ${time}`;

  return formatSnoozePresetTime(ms, nowMs);
};

export const buildSnoozePresets = (nowMs = Date.now()): SnoozePreset[] => {
  const now = new Date(nowMs);
  const presets: SnoozePreset[] = [];

  const laterToday = computeLaterToday(now);
  if (laterToday) {
    presets.push({
      id: "later_today",
      label: "Later today",
      at: laterToday.getTime(),
      timeLabel: formatSnoozePresetTime(laterToday.getTime(), nowMs),
    });
  }

  const tomorrow = atLocalMorning(now, 1);
  presets.push({
    id: "tomorrow",
    label: "Tomorrow",
    at: tomorrow.getTime(),
    timeLabel: formatSnoozePresetTime(tomorrow.getTime(), nowMs),
  });

  const in3Days = atLocalMorning(now, 3);
  presets.push({
    id: "in_3_days",
    label: "In 3 days",
    at: in3Days.getTime(),
    timeLabel: formatSnoozePresetTime(in3Days.getTime(), nowMs),
  });

  const day = now.getDay(); // 0 = Sun ... 6 = Sat
  const daysToNextMonday = day === 0 ? 1 : 8 - day;
  const nextWeekDays = daysToNextMonday >= 4 ? daysToNextMonday : 7;
  const nextWeek = atLocalMorning(now, nextWeekDays);
  presets.push({
    id: "next_week",
    label: "Next week",
    at: nextWeek.getTime(),
    timeLabel: formatSnoozePresetTime(nextWeek.getTime(), nowMs),
  });

  return presets;
};

export const toDateTimeLocalValue = (ms: number): string => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const parseDateTimeLocalValue = (value: string): number | null => {
  if (!value.trim()) return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

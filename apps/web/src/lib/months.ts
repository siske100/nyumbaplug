/** Calendar-month helpers for the dashboard charts. */
export interface MonthSlot { key: string; label: string }

export const monthKey = (value: string | Date) => {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}-${date.getMonth()}`;
};

/** The last `count` calendar months, oldest first, ending with the current month. */
export function lastMonths(count = 6, now = new Date()): MonthSlot[] {
  const formatter = new Intl.DateTimeFormat("en", { month: "short" });
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (count - 1 - index), 1);
    return { key: monthKey(date), label: formatter.format(date) };
  });
}

/** Sum (or count) items into the month slots. Items outside the range are ignored. */
export function bucketByMonth<T>(slots: MonthSlot[], items: readonly T[], at: (item: T) => string | null | undefined, weight: (item: T) => number = () => 1): number[] {
  const totals = new Map(slots.map((slot) => [slot.key, 0]));
  for (const item of items) {
    const when = at(item);
    if (!when) continue;
    const key = monthKey(when);
    if (totals.has(key)) totals.set(key, (totals.get(key) ?? 0) + weight(item));
  }
  return slots.map((slot) => totals.get(slot.key) ?? 0);
}

/** Percentage change from the previous month to the latest. null when there is nothing to compare. */
export function monthDelta(values: number[]): number | null {
  const last = values[values.length - 1], prev = values[values.length - 2];
  if (last === undefined || prev === undefined || prev <= 0) return null;
  return ((last - prev) / prev) * 100;
}

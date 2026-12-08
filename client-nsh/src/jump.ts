// "2026-11", or "2026/11", or just a year: the thing a person types when they know
// when the photo was taken and do not want to scrub the timeline (rule 9).

export interface MonthJump {
  year: number;
  /** 1–12, or 0 for "the first month of the year". */
  month: number;
}

/** A typed month, or null when it is not one. Years are 1900–2999. */
export function parseMonth(text: string): MonthJump | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const match = /^(\d{4})(?:[-/.](\d{1,2}))?$/.exec(trimmed);
  if (match === null) return null;
  const year = Number(match[1]);
  if (year < 1900 || year > 2999) return null;
  const month = match[2] === undefined ? 0 : Number(match[2]);
  if (month < 0 || month > 12) return null;
  return { year, month };
}

/** A jump as the label the toolbar and the toast show: `2026 年 11 月`, `2026 年`. */
export function jumpLabel(jump: MonthJump): string {
  return jump.month === 0 ? `${jump.year} 年` : `${jump.year} 年 ${jump.month} 月`;
}

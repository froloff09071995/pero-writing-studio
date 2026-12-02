/**
 * Даты внутри истории. Допустимы `ГГГГ`, `ГГГГ-ММ` и `ГГГГ-ММ-ДД` (как в ISO 8601),
 * при желании со временем через пробел или `T`: `1998-10-03 23:40`.
 * Года до нашей эры и вымышленные календари пока не поддерживаются — такие даты считаются неразобранными.
 */
export interface StoryDate {
  year: number;
  month?: number;
  day?: number;
  /** Строка для сортировки: `1998-10-03 23:40`, недостающие части — нулями. */
  key: string;
}

const DATE_RE = /^(\d{1,4})(?:-(\d{1,2})(?:-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?)?)?$/;

export function parseStoryDate(input: string | undefined): StoryDate | undefined {
  if (!input) return undefined;
  const m = DATE_RE.exec(input.trim());
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : undefined;
  const day = m[3] ? Number(m[3]) : undefined;
  if (month !== undefined && (month < 1 || month > 12)) return undefined;
  if (day !== undefined && (day < 1 || day > 31)) return undefined;
  const pad = (n: number | undefined, w: number): string => String(n ?? 0).padStart(w, '0');
  const time = m[4] ? `${pad(Number(m[4]), 2)}:${m[5]}` : '00:00';
  const d: StoryDate = { year, key: `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)} ${time}` };
  if (month !== undefined) d.month = month;
  if (day !== undefined) d.day = day;
  return d;
}

/** Полных лет на дату `at` для родившегося `born`. Если точности не хватает — по годам. */
export function ageAt(born: StoryDate, at: StoryDate): number {
  let age = at.year - born.year;
  if (born.month !== undefined && at.month !== undefined) {
    const bd = born.day ?? 1;
    const ad = at.day ?? 31;
    if (at.month < born.month || (at.month === born.month && ad < bd)) age--;
  }
  return age;
}

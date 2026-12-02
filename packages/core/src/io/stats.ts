import { writeAtomic } from './atomic.js';
import type { FsAdapter } from './fs.js';

/** Статистика письма по дням (SPEC 4.7). */
export const STATS_FILE = '.pero/stats.json';

export interface DayStats {
  /** Чистый прирост слов за день (может быть отрицательным, если текст сокращали). */
  written: number;
  /** Всего слов в рукописи на конец дня (по последнему сохранению). */
  total: number;
}

export interface StatsFile {
  version: 1;
  /** Ключ — дата `ГГГГ-ММ-ДД` по местному времени автора. */
  days: Record<string, DayStats>;
  [key: string]: unknown;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Дата по местному времени: день писателя заканчивается в его полночь, а не по UTC. */
export function localDay(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function readStats(fs: FsAdapter): Promise<StatsFile> {
  const empty: StatsFile = { version: 1, days: {} };
  if (!(await fs.exists(STATS_FILE))) return empty;
  try {
    const raw = JSON.parse(await fs.readText(STATS_FILE)) as Partial<StatsFile>;
    if (!raw || typeof raw !== 'object' || typeof raw.days !== 'object' || raw.days === null) return empty;
    const days: Record<string, DayStats> = {};
    for (const [k, v] of Object.entries(raw.days)) {
      if (DAY_RE.test(k) && typeof v?.written === 'number' && typeof v?.total === 'number') days[k] = v;
    }
    return { ...raw, version: 1, days };
  } catch {
    // Повреждённый файл не мешает работе: статистика начнётся заново, текст не затронут.
    return empty;
  }
}

const queues = new WeakMap<FsAdapter, Promise<unknown>>();

/**
 * Учитывает изменение числа слов: `delta` прибавляется к сегодняшнему приросту,
 * `total` — текущий объём рукописи. Записи в файл идут по очереди. Возвращает обновлённую статистику.
 */
export function recordWords(
  fs: FsAdapter,
  delta: number,
  total: number,
  now = new Date(),
): Promise<StatsFile> {
  const run = async (): Promise<StatsFile> => {
    if (delta === 0 && !(await fs.exists(STATS_FILE))) return readStats(fs);
    const stats = await readStats(fs);
    const key = localDay(now);
    const day = stats.days[key] ?? { written: 0, total };
    stats.days[key] = { written: day.written + delta, total };
    await fs.mkdir('.pero');
    await writeAtomic(fs, STATS_FILE, `${JSON.stringify(stats, null, 2)}\n`);
    return stats;
  };
  const prev = queues.get(fs) ?? Promise.resolve();
  const next = prev.then(run, run);
  queues.set(fs, next);
  return next;
}

export interface DayPoint {
  day: string;
  written: number;
}

/** Ряд за последние `count` дней, включая сегодняшний; дни без письма — с нулём. */
export function wordsByDay(stats: StatsFile, count = 30, now = new Date()): DayPoint[] {
  const out: DayPoint[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDay(d);
    out.push({ day: key, written: stats.days[key]?.written ?? 0 });
  }
  return out;
}

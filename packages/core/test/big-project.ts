import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXAMPLE_DIR = fileURLToPath(new URL('../../../examples/lighthouse', import.meta.url));

/**
 * Большой проект для замеров (SPEC 7): копия примера, где 8 сцен размножены до `scenes` штук
 * по ~`words` слов. Метаданные (POV, персонажи, места, арки, даты) берутся из сцен примера,
 * так что аналитика находит упоминания, как в настоящей рукописи.
 *
 * Из командной строки (Node 22.18+): `pnpm big-project <пустая папка>` — для проверки приложения.
 */
export async function makeBigProject(dir: string, scenes = 500, words = 620): Promise<void> {
  await fsp.cp(EXAMPLE_DIR, dir, { recursive: true });
  const sceneDir = path.join(dir, 'scenes');
  const sources = (await fsp.readdir(sceneDir)).filter((f) => f.endsWith('.md')).sort();
  const parts = await Promise.all(
    sources.map(async (f) => {
      const raw = await fsp.readFile(path.join(sceneDir, f), 'utf8');
      const end = raw.indexOf('\n---', 4);
      const head = raw.slice(4, end).split('\n');
      const body = raw.slice(end + 4).trim();
      return { head, body };
    }),
  );
  for (const f of sources) await fsp.rm(path.join(sceneDir, f));

  const ids: string[] = [];
  await Promise.all(
    Array.from({ length: scenes }, (_, i) => {
      const src = parts[i % parts.length]!;
      const id = `s${i + 1}`;
      ids.push(id);
      const head = src.head
        .filter((l) => !/^(id|title|storyDate):/.test(l))
        .concat([`id: ${id}`, `title: Сцена ${i + 1}`, `storyDate: ${storyDate(i)}`]);
      const paras = src.body.split(/\n\s*\n/);
      const out: string[] = [];
      let n = 0;
      for (let k = 0; n < words; k++) {
        // Сдвиг по номеру сцены — сцены не одинаковые, хотя собраны из одних абзацев.
        const p = paras[(k + i) % paras.length]!;
        out.push(p);
        n += p.split(/\s+/).length;
      }
      return fsp.writeFile(
        path.join(sceneDir, `${id}.md`),
        `---\n${head.join('\n')}\n---\n${out.join('\n\n')}\n`,
      );
    }),
  );
  ids.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));

  const meta = JSON.parse(await fsp.readFile(path.join(dir, 'project.json'), 'utf8')) as {
    volumes: { id: string; title: string; chapters: { id: string; title: string; scenes: string[] }[] }[];
  };
  const perChapter = 10;
  const chapters = Array.from({ length: Math.ceil(scenes / perChapter) }, (_, c) => ({
    id: `c${c + 1}`,
    title: `Глава ${c + 1}`,
    scenes: ids.slice(c * perChapter, (c + 1) * perChapter),
  }));
  const half = Math.ceil(chapters.length / 2);
  meta.volumes = [
    { id: 'v1', title: 'Часть первая', chapters: chapters.slice(0, half) },
    { id: 'v2', title: 'Часть вторая', chapters: chapters.slice(half) },
  ];
  await fsp.writeFile(path.join(dir, 'project.json'), JSON.stringify(meta, null, 2));
}

function storyDate(i: number): string {
  const d = new Date(Date.UTC(1998, 7, 21) + Math.floor(i / 3) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out) {
    console.error('Укажите папку: pnpm big-project <папка>');
    process.exit(1);
  }
  await fsp.mkdir(out, { recursive: true });
  if ((await fsp.readdir(out)).length > 0) {
    console.error(`Папка не пуста: ${out}`);
    process.exit(1);
  }
  await makeBigProject(out);
  console.error(`Готово: ${out}`);
}

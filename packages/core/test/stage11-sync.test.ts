import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Project,
  SYNC_TRASH_DIR,
  conflictOriginal,
  ensureGitignore,
  findSyncConflicts,
  looksLikeConflict,
  readSyncConflict,
  resolveSyncConflict,
} from '../src/index.js';
import { exampleCopy } from './helpers.js';

const yes = () => true;
const no = () => false;

describe('копии-конфликты облачных папок', () => {
  it('узнаёт имена Dropbox, Nextcloud, Яндекс Диска, OneDrive, Google Диска и Syncthing', () => {
    expect(conflictOriginal("s_a (Ilya's conflicted copy 2026-01-02).md", no)).toEqual({
      original: 's_a.md',
      source: 'conflicted-copy',
    });
    expect(conflictOriginal('s_a (конфликтующая копия Илья 2026-01-02).md', no)?.original).toBe('s_a.md');
    expect(conflictOriginal('s_a (conflict 2026-01-02 101010).md', no)?.original).toBe('s_a.md');
    expect(conflictOriginal('s_a.sync-conflict-20260102-101010-ABCDEFG.md', no)).toEqual({
      original: 's_a.md',
      source: 'syncthing',
    });
    expect(conflictOriginal('s_a-DESKTOP-K2J4.md', yes)).toEqual({
      original: 's_a.md',
      source: 'computer-name',
    });
    expect(conflictOriginal('s_a (1).md', yes)).toEqual({ original: 's_a.md', source: 'numbered' });
    expect(conflictOriginal('project (2).json', yes)?.original).toBe('project.json');
  });

  it('не принимает обычные имена за копии', () => {
    expect(conflictOriginal('s_abc.md', yes)).toBeUndefined();
    // «(1)» и «-ИМЯ-ПК» — только при существующем исходном файле.
    expect(conflictOriginal('s_a (1).md', no)).toBeUndefined();
    expect(conflictOriginal('s_a-DESKTOP-K2J4.md', no)).toBeUndefined();
    // Строчные суффиксы — это ID Пера, а не имя компьютера.
    expect(conflictOriginal('s_a-b2.md', yes)).toBeUndefined();
    expect(looksLikeConflict('scenes/s_a.md')).toBe(false);
    expect(looksLikeConflict('scenes/s_a (conflicted copy).md')).toBe(true);
  });

  it('находит копии в сценах, персонажах, переводах и project.json', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const id = p.sceneOrder()[0]!;
    const ch = [...p.characters.keys()][0]!;
    await fsp.writeFile(path.join(dir, `scenes/${id} (conflicted copy 2026-01-02).md`), 'x');
    await fsp.writeFile(path.join(dir, `characters/${ch}-LAPTOP-7.md`), 'x');
    await fsp.writeFile(path.join(dir, 'project (1).json'), '{}');
    await fsp.writeFile(path.join(dir, 'notes.txt (1).md'), 'x'); // не в папке проекта — пропускается
    await fsp.mkdir(path.join(dir, 'translations/en'), { recursive: true });
    await fsp.writeFile(path.join(dir, `translations/en/${id}.md`), 'a');
    await fsp.writeFile(
      path.join(dir, `translations/en/${id}.sync-conflict-20260102-101010-ABCDEFG.md`),
      'b',
    );
    const found = await findSyncConflicts(fs);
    expect(found.map((c) => c.original).sort()).toEqual(
      [`characters/${ch}.md`, 'project.json', `scenes/${id}.md`, `translations/en/${id}.md`].sort(),
    );
  });

  it('разбор: «оставить мою» убирает копию в корзину, «взять копию» заменяет файл; ничего не теряется', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const [a, b] = p.sceneOrder();
    const rawA = await fsp.readFile(path.join(dir, `scenes/${a}.md`), 'utf8');
    const rawB = await fsp.readFile(path.join(dir, `scenes/${b}.md`), 'utf8');
    const theirsA = rawA.replace(/\n*$/, '\n\nАбзац с другого компьютера.\n');
    await fsp.writeFile(path.join(dir, `scenes/${a} (conflicted copy).md`), theirsA);
    await fsp.writeFile(path.join(dir, `scenes/${b} (conflicted copy).md`), `${rawB}\nчужое\n`);
    const [ca, cb] = await findSyncConflicts(fs);
    const conflictA = [ca, cb].find((c) => c!.original === `scenes/${a}.md`)!;
    const conflictB = [ca, cb].find((c) => c!.original === `scenes/${b}.md`)!;
    expect(await readSyncConflict(fs, conflictA)).toEqual({ original: rawA, copy: theirsA });

    const now = new Date('2026-01-02T10:00:00Z');
    await resolveSyncConflict(p, conflictA, 'copy', now);
    expect(p.getScene(a!)!.text).toContain('Абзац с другого компьютера.');
    expect(await fsp.readFile(path.join(dir, `scenes/${a}.md`), 'utf8')).toBe(theirsA);
    const trash = path.join(dir, SYNC_TRASH_DIR, '2026-01-02T10-00-00.000Z');
    expect(await fsp.readFile(path.join(trash, `scenes/${a}.md`), 'utf8')).toBe(rawA);
    expect(await fsp.readFile(path.join(trash, `scenes/${a} (conflicted copy).md`), 'utf8')).toBe(theirsA);

    await resolveSyncConflict(p, conflictB, 'original', now);
    expect(await fsp.readFile(path.join(dir, `scenes/${b}.md`), 'utf8')).toBe(rawB);
    expect(await findSyncConflicts(fs)).toEqual([]);
  });

  it('.gitignore дополняется, а не переписывается', async () => {
    const { dir, fs } = await exampleCopy();
    await fsp.writeFile(path.join(dir, '.gitignore'), 'my-notes/\n*.tmp\n');
    expect(await ensureGitignore(fs)).toBe(true);
    const text = await fsp.readFile(path.join(dir, '.gitignore'), 'utf8');
    expect(text.startsWith('my-notes/\n*.tmp\n')).toBe(true);
    expect(text).toContain('.pero/trash/');
    expect(text.match(/\*\.tmp/g)).toHaveLength(1);
    expect(await ensureGitignore(fs)).toBe(false);
  });
});

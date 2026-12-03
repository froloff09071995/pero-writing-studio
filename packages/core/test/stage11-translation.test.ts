import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Project,
  TRANSLATION_HISTORY_DIR,
  TranslationError,
  addTranslationLanguage,
  exportProject,
  loadTranslations,
  readTranslation,
  removeTranslationLanguage,
  textHash,
  translationLanguages,
  translationPath,
  translationState,
  translationStatus,
  writeTranslation,
} from '../src/index.js';
import { exampleCopy } from './helpers.js';

async function open() {
  const { dir, fs } = await exampleCopy();
  return { dir, p: await Project.open(fs) };
}

describe('параллельный перевод', () => {
  it('языки перевода: добавляются, не дублируются, язык книги нельзя', async () => {
    const { p } = await open();
    expect(translationLanguages(p)).toEqual([]);
    expect(await addTranslationLanguage(p, 'EN')).toEqual(['en']);
    expect(await addTranslationLanguage(p, 'en')).toEqual(['en']);
    await expect(addTranslationLanguage(p, 'ru')).rejects.toThrow(TranslationError);
    await expect(addTranslationLanguage(p, '../x')).rejects.toThrow(/языка/);
    const again = await Project.open(p.fs);
    expect(translationLanguages(again)).toEqual(['en']);
    expect(await removeTranslationLanguage(again, 'en')).toEqual([]);
  });

  it('перевод пишется в translations/<язык>/<сцена>.md; оригинал не меняется', async () => {
    const { dir, p } = await open();
    const id = p.sceneOrder()[0]!;
    const before = await fsp.readFile(path.join(dir, `scenes/${id}.md`), 'utf8');
    const t = await writeTranslation(p, {
      sceneId: id,
      lang: 'en',
      title: 'Arrival',
      text: 'The *sea* was calm.\n\n',
    });
    expect(t.text).toBe('The *sea* was calm.');
    expect(translationPath('en', id)).toBe(`translations/en/${id}.md`);
    const raw = await fsp.readFile(path.join(dir, `translations/en/${id}.md`), 'utf8');
    expect(raw).toContain('title: Arrival');
    expect(raw).toContain('source:');
    expect(await fsp.readFile(path.join(dir, `scenes/${id}.md`), 'utf8')).toBe(before);
    const back = await readTranslation(p.fs, 'en', id);
    expect(back).toMatchObject({ sceneId: id, lang: 'en', title: 'Arrival', text: 'The *sea* was calm.' });
    // Отпечаток вида «883e2425» YAML пишет в кавычках, чтобы он не стал числом; читается строкой.
    expect(back!.source).toBe(textHash(p.getScene(id)!.text));
    expect(await readTranslation(p.fs, 'en', p.sceneOrder()[1]!)).toBeUndefined();
    await expect(writeTranslation(p, { sceneId: 'nope', lang: 'en', text: 'x' })).rejects.toThrow(
      /не найдена/,
    );
    expect(() => translationPath('en', '../s1')).toThrow(TranslationError);
  });

  it('состояние: нет, готов, устарел после правки оригинала (пробелы не считаются)', async () => {
    const { p } = await open();
    const [a, b] = p.sceneOrder();
    await writeTranslation(p, { sceneId: a!, lang: 'en', text: 'Done.' });
    let st = await translationStatus(p, 'en');
    expect(st.items.find((i) => i.sceneId === a)!.state).toBe('done');
    expect(st.items.find((i) => i.sceneId === b)!.state).toBe('missing');
    expect(st.done).toBe(1);
    expect(st.missing).toBe(p.sceneOrder().length - 1);

    const s = p.getScene(a!)!;
    expect(
      translationState(`  ${s.text.replace(/\n/g, '  \n')}  `, await readTranslation(p.fs, 'en', a!)),
    ).toBe('done');
    await p.saveScene({ ...s, text: `${s.text}\n\nНовый абзац.` });
    st = await translationStatus(p, 'en');
    expect(st.items.find((i) => i.sceneId === a)!.state).toBe('stale');
    expect(st.stale).toBe(1);
    expect(translationState('x', { sceneId: a!, lang: 'en', text: '   ' })).toBe('missing');
  });

  it('прежняя версия перевода сохраняется в истории', async () => {
    const { dir, p } = await open();
    const id = p.sceneOrder()[0]!;
    await writeTranslation(p, { sceneId: id, lang: 'en', text: 'One.' }, new Date('2026-01-01T10:00:00Z'));
    await writeTranslation(p, { sceneId: id, lang: 'en', text: 'One.' }, new Date('2026-01-01T10:01:00Z'));
    await writeTranslation(p, { sceneId: id, lang: 'en', text: 'Two.' }, new Date('2026-01-01T10:02:00Z'));
    const hist = await fsp.readdir(path.join(dir, TRANSLATION_HISTORY_DIR, 'en', id));
    expect(hist).toHaveLength(1);
    expect(await fsp.readFile(path.join(dir, TRANSLATION_HISTORY_DIR, 'en', id, hist[0]!), 'utf8')).toContain(
      'One.',
    );
  });

  it('выгрузка перевода: тексты и названия переведённых сцен, язык книги, остальное — в оригинале', async () => {
    const { p } = await open();
    const [a, b] = p.sceneOrder();
    await writeTranslation(p, { sceneId: a!, lang: 'en', title: 'Arrival', text: 'The sea was calm.' });
    const scenes = await loadTranslations(p, 'en');
    expect([...scenes.keys()]).toEqual([a]);
    const md = new TextDecoder().decode(
      exportProject(p, 'md', {
        sceneTitles: true,
        translation: { lang: 'en', scenes, title: 'The Lighthouse' },
      }).data,
    );
    expect(md.startsWith('# The Lighthouse\n')).toBe(true);
    expect(md).toContain('Arrival\n\nThe sea was calm.');
    expect(md).toContain(p.getScene(b!)!.title);
    const fb2 = new TextDecoder().decode(
      exportProject(p, 'fb2', { translation: { lang: 'en', scenes } }).data,
    );
    expect(fb2).toContain('<lang>en</lang>');
  });
});

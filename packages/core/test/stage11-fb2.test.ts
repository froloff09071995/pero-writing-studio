import { describe, expect, it } from 'vitest';
import {
  Project,
  collectBook,
  exportFb2,
  exportProject,
  importFormatOf,
  parseFb2Xml,
  parseImport,
  splitParagraphs,
  writeZip,
} from '../src/index.js';
import { NodeFsAdapter } from '../src/node.js';
import { exampleCopy, tempDir } from './helpers.js';

const dec = new TextDecoder();
const enc = new TextEncoder();

/** Теги XML сбалансированы (без DTD и комментариев — FB2 их не содержит). */
function balanced(xml: string): boolean {
  const stack: string[] = [];
  for (const t of xml.replace(/<\?xml[^>]*>/g, '').matchAll(/<(\/?)([\w:-]+)[^>]*?(\/?)>/g)) {
    if (t[3]) continue;
    if (t[1]) {
      if (stack.pop() !== t[2]) return false;
    } else stack.push(t[2]!);
  }
  return stack.length === 0;
}

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>sf</genre><author><first-name>Анна</first-name><last-name>Ветрова</last-name></author>
<book-title>Северный мыс</book-title><lang>ru</lang></title-info></description>
<body>
<title><p>Северный мыс</p></title>
<epigraph><p>Свет — это обещание.</p><text-author>Смотритель</text-author></epigraph>
<section><title><p>Часть первая</p></title>
  <section><title><p>Глава 1</p><p>Прибытие</p></title>
    <p>Первый <emphasis>абзац</emphasis> &amp; ещё.</p>
    <empty-line/>
    <p>Второй <strong>абзац</strong>.</p>
    <subtitle>* * *</subtitle>
    <p>Вторая сцена.</p>
  </section>
  <section><title><p>Глава 2</p></title>
    <section><p>Без заголовка, сцена один.</p></section>
    <section><p>Сцена два.</p><poem><stanza><v>Строка стиха</v></stanza></poem></section>
  </section>
</section>
<section><title><p>Часть вторая</p></title>
  <section><title><p>Глава 3</p></title><p>Конец.<a l:href="#n1" type="note">[1]</a></p></section>
</section>
</body>
<body name="notes"><section id="n1"><title><p>1</p></title><p>Сноска.</p></section></body>
</FictionBook>`;

describe('FB2: импорт', () => {
  it('тома, главы и сцены по вложенным секциям; курсив, жирный и разделители', async () => {
    const book = await parseImport('Мыс.fb2', enc.encode(SAMPLE));
    expect(book.title).toBe('Северный мыс');
    // Эпиграф до первой секции не теряется: он становится вступительной главой.
    expect(book.volumes.map((v) => v.title)).toEqual([undefined, 'Часть первая', 'Часть вторая']);
    expect(book.volumes[0]!.chapters[0]!.scenes[0]!.text).toBe('Свет — это обещание.\n\nСмотритель');
    const [g1, g2] = book.volumes[1]!.chapters;
    expect(g1!.title).toBe('Глава 1 Прибытие');
    expect(g1!.scenes.map((s) => s.text)).toEqual([
      'Первый *абзац* & ещё.\n\nВторой **абзац**.',
      'Вторая сцена.',
    ]);
    expect(g2!.scenes.map((s) => s.text)).toEqual([
      'Без заголовка, сцена один.',
      'Сцена два.\n\nСтрока стиха',
    ]);
    // Сноски из тела notes не попадают в текст, номер ссылки остаётся.
    expect(book.volumes[2]!.chapters[0]!.scenes[0]!.text).toBe('Конец.[1]');
    expect(JSON.stringify(book)).not.toContain('Сноска');
  });

  it('windows-1251 и .fb2.zip', async () => {
    const xml = SAMPLE.replace('encoding="UTF-8"', 'encoding="windows-1251"');
    // Кодируем в 1251 вручную: кириллица А…я → 0xC0…0xFF, ё → 0xB8, Ё → 0xA8.
    const bytes = Uint8Array.from(
      [...xml].map((ch) => {
        const c = ch.codePointAt(0)!;
        if (c >= 0x410 && c <= 0x44f) return c - 0x410 + 0xc0;
        if (c === 0x451) return 0xb8;
        if (c === 0x401) return 0xa8;
        if (c === 0x2014) return 0x97;
        if (c > 127) throw new Error(`нет в 1251: ${ch}`);
        return c;
      }),
    );
    const book = await parseImport('Мыс.fb2', bytes);
    expect(book.title).toBe('Северный мыс');
    const zipped = writeZip([{ name: 'book/Мыс.fb2', data: enc.encode(SAMPLE) }]);
    expect(importFormatOf('Мыс.fb2.zip')).toBe('fb2');
    const fromZip = await parseImport('Мыс.fb2.zip', zipped);
    expect(fromZip.volumes).toHaveLength(3);
  });

  it('не FB2 и архив без книги — понятные ошибки', async () => {
    await expect(parseImport('x.fb2', enc.encode('<html></html>'))).rejects.toThrow(/FictionBook/);
    await expect(parseImport('x.fb2.zip', writeZip([{ name: 'a.txt', data: 'x' }]))).rejects.toThrow(/\.fb2/);
    expect(parseFb2Xml('<FictionBook></FictionBook>').markdown).toBe('');
  });
});

describe('FB2: экспорт', () => {
  it('корректный XML с описанием, автором и секциями; открывается обратно', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const r = exportProject(p, 'fb2', { author: 'Анна Ветрова', now: new Date('2026-05-06T00:00:00Z') });
    expect(r.ext).toBe('fb2');
    const xml = dec.decode(r.data);
    expect(balanced(xml)).toBe(true);
    expect(xml).toContain('<first-name>Анна</first-name><last-name>Ветрова</last-name>');
    expect(xml).toContain(`<lang>${p.meta.settings.language}</lang>`);
    expect(xml).toContain('<date value="2026-05-06">2026-05-06</date>');

    const back = await parseImport('x.fb2', r.data);
    const orig = collectBook(p);
    expect(back.title).toBe(p.meta.title);
    const flatOrig = orig.volumes.flatMap((v) => v.chapters);
    const flatBack = back.volumes.flatMap((v) => v.chapters);
    expect(flatBack.map((c) => c.title)).toEqual(flatOrig.map((c) => c.title));
    expect(flatBack.map((c) => c.scenes.length)).toEqual(flatOrig.map((c) => c.scenes.length));
    expect(flatBack[0]!.scenes[0]!.text).toBe(splitParagraphs(flatOrig[0]!.scenes[0]!.text).join('\n\n'));
  });

  it('названия сцен — вложенные секции; экранирование и автор из настроек', async () => {
    const dir = await tempDir();
    const p = await Project.create(new NodeFsAdapter(dir), 'Книга <&>');
    p.meta.settings.author = 'Псевдоним';
    const v = await p.createVolume('Том');
    const c = await p.createChapter(v.id, 'Глава 1');
    await p.createScene(c.id, { title: 'А <1>', text: 'Первый *абзац* & ещё.\nСтрока.\n' });
    await p.createScene(c.id, { title: 'Б', text: '' });
    const xml = dec.decode(exportProject(p, 'fb2', { sceneTitles: true }).data);
    expect(balanced(xml)).toBe(true);
    expect(xml).toContain('<nickname>Псевдоним</nickname>');
    expect(xml).toContain('<book-title>Книга &lt;&amp;&gt;</book-title>');
    expect(xml).toContain('<p>Первый <emphasis>абзац</emphasis> &amp; ещё.</p>\n'.trim().slice(0, 20));
    const back = await parseImport('x.fb2', enc.encode(xml));
    expect(back.volumes[0]!.chapters[0]!.scenes.map((s) => s.title)).toEqual(['А <1>', 'Б']);
    expect(back.volumes[0]!.chapters[0]!.scenes[0]!.text).toBe('Первый *абзац* & ещё.\n\nСтрока.');
  });

  it('без автора — пустой nickname (поле обязательно)', () => {
    const xml = exportFb2({ title: 'К', language: 'en', volumes: [] });
    expect(xml).toContain('<author><nickname></nickname></author>');
    expect(xml).toContain('<lang>en</lang>');
    expect(balanced(xml)).toBe(true);
  });
});

describe('настройки книги: автор и язык', () => {
  it('сохраняются в project.json; пустой автор убирается; неверный код языка — ошибка', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    await p.updateMeta({ author: '  Анна Ветрова ', language: 'EN' });
    const again = await Project.open(fs);
    expect(again.meta.settings.author).toBe('Анна Ветрова');
    expect(again.meta.settings.language).toBe('en');
    await again.updateMeta({ author: '' });
    expect(again.meta.settings.author).toBeUndefined();
    await expect(again.updateMeta({ language: 'русский' })).rejects.toThrow(/язык/);
  });
});

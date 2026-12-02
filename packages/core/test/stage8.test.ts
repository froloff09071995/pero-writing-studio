import { promises as fsp } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  ClaudeConfigError,
  Project,
  applyImport,
  claudeCodeCommand,
  claudeDesktopConfigPath,
  collectBook,
  crc32,
  docxToMarkdown,
  exportMarkdown,
  exportProject,
  inlineRuns,
  mcpServerEntry,
  mergeClaudeDesktopConfig,
  splitParagraphs,
  parseImport,
  parseMarkdownBook,
  parsePlainBook,
  readZip,
  summarizeImport,
  writeZip,
} from '../src/index.js';
import { NodeFsAdapter } from '../src/node.js';
import { exampleCopy, tempDir } from './helpers.js';

const dec = new TextDecoder();
const enc = new TextEncoder();

function titles(book: ReturnType<typeof parseMarkdownBook>) {
  return book.volumes.map((v) => ({
    v: v.title,
    c: v.chapters.map((c) => [c.title, c.scenes.map((s) => s.title)]),
  }));
}

describe('zip', () => {
  it('записывает и читает архив без сжатия', async () => {
    const zip = writeZip([
      { name: 'mimetype', data: 'application/epub+zip' },
      { name: 'папка/файл.txt', data: 'Привет, мир' },
    ]);
    const files = await readZip(zip);
    expect([...files.keys()]).toEqual(['mimetype', 'папка/файл.txt']);
    expect(dec.decode(files.get('папка/файл.txt'))).toBe('Привет, мир');
    // mimetype — первый файл, без сжатия, сразу после заголовка (требование EPUB).
    expect(dec.decode(zip.subarray(30, 38))).toBe('mimetype');
    expect(dec.decode(zip.subarray(38, 58))).toBe('application/epub+zip');
  });

  it('crc32 совпадает с эталоном', () => {
    expect(crc32(enc.encode('123456789')).toString(16)).toBe('cbf43926');
  });

  it('читает deflate (как в файлах Word)', async () => {
    const data = enc.encode('сжатый текст '.repeat(50));
    const comp = deflateRawSync(data);
    const name = enc.encode('a.txt');
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(14, crc32(data), true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    central.set(name, 46);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, local.length + comp.length, true);
    const zip = new Uint8Array([...local, ...comp, ...central, ...end]);
    expect(dec.decode((await readZip(zip)).get('a.txt'))).toBe('сжатый текст '.repeat(50));
  });

  it('не ZIP — понятная ошибка', async () => {
    await expect(readZip(enc.encode('просто текст'))).rejects.toThrow(/не ZIP/);
  });
});

describe('импорт Markdown и текста', () => {
  it('один уровень заголовков — главы, сцены по разделителям; первый одиночный # — название', () => {
    const book = parseMarkdownBook(
      '# Маяк\n\n## Глава 1\n\nПервая сцена.\n\n* * *\n\nВторая сцена,\nв две строки.\n\n## Глава 2\n\nТретья.\n',
    );
    expect(book.title).toBe('Маяк');
    expect(titles(book)).toEqual([
      {
        v: undefined,
        c: [
          ['Глава 1', ['Первая сцена.', 'Вторая сцена']],
          ['Глава 2', ['Третья.']],
        ],
      },
    ]);
    expect(book.volumes[0]!.chapters[0]!.scenes[1]!.text).toBe('Вторая сцена,\nв две строки.');
  });

  it('два уровня — главы и сцены с названиями; три — тома, главы, сцены', () => {
    const two = parseMarkdownBook(
      '# Глава А\n\n## Утро\n\nТекст.\n\n## Вечер\n\nЕщё.\n\n# Глава Б\n\nБез сцен.\n',
    );
    expect(titles(two)).toEqual([
      {
        v: undefined,
        c: [
          ['Глава А', ['Утро', 'Вечер']],
          ['Глава Б', ['Без сцен.']],
        ],
      },
    ]);
    const three = parseMarkdownBook(
      '# Часть 1\n\n## Глава 1\n\n### Сцена 1\n\nА.\n\n# Часть 2\n\n## Глава 2\n\n### Сцена 2\n\nБ.\n',
    );
    expect(titles(three)).toEqual([
      { v: 'Часть 1', c: [['Глава 1', ['Сцена 1']]] },
      { v: 'Часть 2', c: [['Глава 2', ['Сцена 2']]] },
    ]);
  });

  it('текст до первого заголовка не теряется', () => {
    const book = parseMarkdownBook('Эпиграф к роману.\n\n# Глава 1\n\nТекст.\n');
    const ch = book.volumes[0]!.chapters;
    expect(ch.map((c) => c.title)).toEqual(['Эпиграф к роману.', 'Глава 1']);
  });

  it('простой текст: «Часть», «Глава», «Пролог» и разделители', () => {
    const book = parsePlainBook(
      'Пролог\n\nВ начале было море.\n\nЧасть первая\n\nГлава 1\n\nВера проснулась.\n\n***\n\nНочь.\n\nГЛАВА 2. Маяк\n\nСвет погас.\n',
    );
    expect(titles(book)).toEqual([
      { v: undefined, c: [['Пролог', ['В начале было море.']]] },
      {
        v: 'Часть первая',
        c: [
          ['Глава 1', ['Вера проснулась.', 'Ночь.']],
          ['ГЛАВА 2. Маяк', ['Свет погас.']],
        ],
      },
    ]);
  });

  it('текст без заголовков — одна глава; длинное начало сцены обрезается многоточием', () => {
    const book = parsePlainBook('Один два три четыре пять шесть семь восемь.\n\n* * *\n\nДальше.');
    const c = book.volumes[0]!.chapters[0]!;
    expect(c.scenes.map((s) => s.title)).toEqual(['Один два три четыре пять шесть…', 'Дальше.']);
    expect(summarizeImport(book)).toEqual({ volumes: 1, chapters: 1, scenes: 2 });
  });

  it('Markdown без заголовков разбирается как простой текст; «Глава» в середине абзаца — не заголовок', () => {
    const book = parseMarkdownBook('Глава 1\n\nНачало. Глава семьи вошла.\n\nГлава 2\n\nКонец.');
    expect(titles(book)[0]!.c.map((c) => c[0])).toEqual(['Глава 1', 'Глава 2']);
  });
});

describe('импорт .docx', () => {
  it('заголовки по стилям, курсив и жирный — в Markdown', async () => {
    const bytes = new Uint8Array(await fsp.readFile(new URL('./fixtures/sample.docx', import.meta.url)));
    const book = await parseImport('Роман.docx', bytes);
    expect(book.title).toBe('Маяк');
    expect(titles(book)).toEqual([
      {
        v: undefined,
        c: [
          ['Глава первая', ['Вера не спала всю ночь &…', 'Утром пришёл Ильдар.']],
          ['Глава вторая', ['Встреча', 'Ночь']],
        ],
      },
    ]);
    const first = book.volumes[0]!.chapters[0]!.scenes[0]!.text;
    expect(first).toBe('Вера *не спала* всю ночь & ждала.\n\nВетер **выл**.');
  });

  it('docxToMarkdown понимает стандартные имена стилей без styles.xml', () => {
    const md = docxToMarkdown(
      '<w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Глава</w:t></w:r></w:p>' +
        '<w:p><w:r><w:rPr><w:i w:val="false"/></w:rPr><w:t>не курсив</w:t></w:r><w:r><w:tab/><w:t>&#x41;</w:t></w:r></w:p></w:body>',
    );
    expect(md).toBe('# Глава\n\nне курсив\tA');
  });

  it('неизвестный формат и повреждённый файл — ошибки', async () => {
    await expect(parseImport('a.pdf', new Uint8Array())).rejects.toThrow(/не поддерживается/);
    await expect(parseImport('a.docx', enc.encode('нет'))).rejects.toThrow(/повреждён/);
  });

  it('applyImport добавляет тома, главы и сцены в конец, не трогая существующее', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const before = p.sceneOrder();
    const book = parseMarkdownBook(
      '# Часть Х\n\n## Глава Х\n\n### Сцена Х\n\nТекст *сцены*.\n\n# Часть Y\n\n## Пусто\n\n### Идея\n',
    );
    const res = await applyImport(p, book, { volumeTitle: 'Импорт' });
    expect(res.volumes.map((v) => v.title)).toEqual(['Часть Х', 'Часть Y']);
    expect(p.sceneOrder().slice(0, before.length)).toEqual(before);
    const [a, b] = res.sceneIds.map((id) => p.scenes.get(id)!);
    expect(a).toMatchObject({ title: 'Сцена Х', status: 'draft', text: 'Текст *сцены*.\n' });
    expect(b).toMatchObject({ title: 'Идея', status: 'idea', text: '' });
    // Всё на диске: проект открывается заново с той же структурой.
    const again = await Project.open(fs);
    expect(again.sceneOrder()).toEqual(p.sceneOrder());
    expect(again.issues).toEqual([]);
  });

  it('главы без тома попадают в новый том с названием книги или в выбранный', async () => {
    const dir = await tempDir();
    const p = await Project.create(new NodeFsAdapter(dir), 'Пусто');
    await applyImport(p, parseMarkdownBook('# Книга\n\n## Г1\n\nА.\n\n## Г2\n\nБ.'), {
      volumeTitle: 'Импорт',
    });
    expect(p.meta.volumes.map((v) => [v.title, v.chapters.map((c) => c.title)])).toEqual([
      ['Книга', ['Г1', 'Г2']],
    ]);
    await applyImport(p, parsePlainBook('Ещё.'), { volumeTitle: 'X', volumeId: p.meta.volumes[0]!.id });
    expect(p.meta.volumes).toHaveLength(1);
    expect(p.meta.volumes[0]!.chapters).toHaveLength(3);
  });
});

describe('экспорт', () => {
  it('inlineRuns: курсив, жирный, экранирование и подчёркивание внутри слова', () => {
    expect(inlineRuns('a *b* **c** ***d*** e_f_g \\*h')).toEqual([
      { text: 'a ', italic: false, bold: false },
      { text: 'b', italic: true, bold: false },
      { text: ' ', italic: false, bold: false },
      { text: 'c', italic: false, bold: true },
      { text: ' ', italic: false, bold: false },
      { text: 'd', italic: true, bold: true },
      { text: ' e_f_g *h', italic: false, bold: false },
    ]);
    expect(inlineRuns('2 * 3 = 6')).toEqual([{ text: '2 * 3 = 6', italic: false, bold: false }]);
    expect(splitParagraphs('А\nБ\n\n\nВ\n')).toEqual(['А\nБ', 'В']);
  });

  it('выбор по томам, главам и сценам в порядке рукописи', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const all = collectBook(p);
    const sceneIds = all.volumes.flatMap((v) => v.chapters.flatMap((c) => c.scenes.map((s) => s.id)));
    expect(sceneIds).toEqual(p.sceneOrder());

    const ch = p.meta.volumes[0]!.chapters[1]!;
    const lone = p.meta.volumes[0]!.chapters[0]!.scenes[0]!;
    const part = collectBook(p, [lone, ch.id]);
    expect(part.volumes.flatMap((v) => v.chapters.flatMap((c) => c.scenes.map((s) => s.id)))).toEqual([
      lone,
      ...ch.scenes,
    ]);
    expect(collectBook(p, [p.meta.volumes[0]!.id]).volumes).toHaveLength(1);
  });

  it('Markdown выгружается и импортируется обратно с той же структурой и текстом', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const md = dec.decode(exportProject(p, 'md').data);
    const book = parseMarkdownBook(md);
    const orig = collectBook(p);
    expect(book.title).toBe(p.meta.title);
    const flatOrig = orig.volumes.flatMap((v) => v.chapters);
    const flatBack = book.volumes.flatMap((v) => v.chapters);
    expect(flatBack.map((c) => c.title)).toEqual(flatOrig.map((c) => c.title));
    expect(flatBack.map((c) => c.scenes.length)).toEqual(flatOrig.map((c) => c.scenes.length));
    expect(flatBack[0]!.scenes[0]!.text).toBe(splitParagraphs(flatOrig[0]!.scenes[0]!.text).join('\n\n'));
  });

  it('с названиями сцен и томов', () => {
    const md = exportMarkdown(
      {
        title: 'К',
        language: 'ru',
        volumes: [
          {
            id: 'v',
            title: 'Т',
            chapters: [{ id: 'c', title: 'Г', scenes: [{ id: 's', title: 'С', text: 'А' }] }],
          },
        ],
      },
      { sceneTitles: true, volumeTitles: true },
    );
    expect(md).toBe('# К\n\n## Т\n\n### Г\n\n#### С\n\nА\n');
    expect(titles(parseMarkdownBook(md))).toEqual([{ v: 'Т', c: [['Г', ['С']]] }]);
  });

  it('текст: без разметки, разделители между сценами', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const ch = p.meta.volumes[0]!.chapters[0]!;
    const txt = dec.decode(exportProject(p, 'txt', { ids: [ch.id] }).data);
    expect(txt.startsWith(`${p.meta.title.toUpperCase()}\n`)).toBe(true);
    expect(txt).toContain(`\n${ch.title}\n`);
    expect(txt).not.toMatch(/\*\*|(?<!\* )\*(?! \*)/);
    if (ch.scenes.length > 1) expect(txt).toContain('* * *');
  });

  it('.docx открывается обратно: заголовки, абзацы и курсив', async () => {
    const dir = await tempDir();
    const p = await Project.create(new NodeFsAdapter(dir), 'Книга <&>');
    const v = await p.createVolume('Том');
    const c = await p.createChapter(v.id, 'Глава 1');
    await p.createScene(c.id, { title: 'А', text: 'Первый *абзац* & ещё.\n\nВторой **абзац**.\n' });
    await p.createScene(c.id, { title: 'Б', text: 'Третий.\n' });
    const r = exportProject(p, 'docx');
    expect(r.scenes).toBe(2);
    const files = await readZip(r.data);
    expect([...files.keys()]).toContain('word/document.xml');
    const back = await parseImport('x.docx', r.data);
    expect(back.title).toBe('Книга <&>');
    expect(back.volumes[0]!.chapters[0]!.title).toBe('Глава 1');
    expect(back.volumes[0]!.chapters[0]!.scenes.map((s) => s.text)).toEqual([
      'Первый *абзац* & ещё.\n\nВторой **абзац**.',
      'Третий.',
    ]);
  });

  it('.epub: mimetype, container, оглавление и главы — корректный XML', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const r = exportProject(p, 'epub', { now: new Date('2026-01-02T03:04:05.678Z') });
    const files = await readZip(r.data);
    const names = [...files.keys()];
    expect(names[0]).toBe('mimetype');
    expect(names).toEqual(
      expect.arrayContaining(['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml']),
    );
    const opf = dec.decode(files.get('OEBPS/content.opf'));
    expect(opf).toContain('<meta property="dcterms:modified">2026-01-02T03:04:05Z</meta>');
    expect(opf).toContain(`<dc:language>${p.meta.settings.language}</dc:language>`);
    const chapters = names.filter((n) => /OEBPS\/c\d+\.xhtml$/.test(n));
    expect(chapters).toHaveLength(p.meta.volumes.reduce((n, v) => n + v.chapters.length, 0));
    // Каждый файл в манифесте существует, а XHTML сбалансирован по тегам.
    for (const m of opf.matchAll(/href="([^"]+)"/g)) expect(files.has(`OEBPS/${m[1]}`)).toBe(true);
    for (const n of names.filter((x) => x.endsWith('.xhtml'))) {
      const body = dec.decode(files.get(n)).replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>/g, '');
      const stack: string[] = [];
      for (const t of body.matchAll(/<(\/?)([a-z0-9]+)[^>]*?(\/?)>/gi)) {
        if (t[3]) continue;
        if (t[1]) expect(stack.pop()).toBe(t[2]);
        else if (!['meta', 'link', 'br'].includes(t[2]!)) stack.push(t[2]!);
      }
      expect(stack).toEqual([]);
    }
  });
});

describe('подключение к Claude', () => {
  const entry = mcpServerEntry('C:\\Program Files\\Pero\\pero-mcp.exe', 'D:\\Книги\\Маяк', 'propose');

  it('аргументы сервера по режиму', () => {
    expect(entry.args).toEqual(['--project', 'D:\\Книги\\Маяк']);
    expect(mcpServerEntry('x', 'p', 'readonly').args).toEqual(['--project', 'p', '--readonly']);
    expect(mcpServerEntry('x', 'p', 'direct').args).toEqual(['--project', 'p', '--direct-edits']);
  });

  it('конфиг: создаётся с нуля, дописывается и заменяет старую запись, не трогая остальное', () => {
    const fresh = mergeClaudeDesktopConfig(undefined, entry);
    expect(JSON.parse(fresh.text)).toEqual({ mcpServers: { pero: entry } });
    expect(fresh).toMatchObject({ replaced: false, changed: true });

    const existing = JSON.stringify({
      theme: 'dark',
      mcpServers: { other: { command: 'o', args: [] }, pero: { command: 'old' } },
    });
    const merged = mergeClaudeDesktopConfig(existing, entry);
    expect(JSON.parse(merged.text)).toEqual({
      theme: 'dark',
      mcpServers: { other: { command: 'o', args: [] }, pero: entry },
    });
    expect(merged.replaced).toBe(true);
    expect(mergeClaudeDesktopConfig(merged.text, entry).changed).toBe(false);
  });

  it('повреждённый конфиг не перезаписывается', () => {
    expect(() => mergeClaudeDesktopConfig('{ сломано', entry)).toThrow(ClaudeConfigError);
    expect(() => mergeClaudeDesktopConfig('[]', entry)).toThrow(ClaudeConfigError);
    expect(() => mergeClaudeDesktopConfig('{"mcpServers": 5}', entry)).toThrow(ClaudeConfigError);
  });

  it('путь к конфигу и команда для Claude Code', () => {
    expect(claudeDesktopConfigPath('C:\\Users\\u\\AppData\\Roaming\\', '\\')).toBe(
      'C:\\Users\\u\\AppData\\Roaming\\Claude\\claude_desktop_config.json',
    );
    expect(claudeCodeCommand(entry)).toBe(
      'claude mcp add pero -- "C:\\Program Files\\Pero\\pero-mcp.exe" --project "D:\\Книги\\Маяк"',
    );
    expect(claudeCodeCommand(mcpServerEntry('/opt/pero/pero-mcp', '/home/u/book', 'readonly'))).toBe(
      'claude mcp add pero -- /opt/pero/pero-mcp --project /home/u/book --readonly',
    );
  });
});

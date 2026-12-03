import type { Project } from '../io/project.js';
import type { ChapterNode, VolumeNode } from '../model/types.js';
import { decodeFb2, parseFb2Xml } from './fb2.js';
import { readZip } from './zip.js';

/** Разобранный текст до записи в проект: тома → главы → сцены. */
export interface ImportedScene {
  title: string;
  text: string;
}
export interface ImportedChapter {
  title: string;
  scenes: ImportedScene[];
}
export interface ImportedVolume {
  /** Пусто — главы попадут в том, выбранный при импорте. */
  title?: string;
  chapters: ImportedChapter[];
}
export interface ImportedBook {
  /** Название книги, если оно стоит отдельным заголовком в начале. */
  title?: string;
  volumes: ImportedVolume[];
}

export type ImportFormat = 'md' | 'txt' | 'docx' | 'fb2';
/** Расширения файлов, которые принимает импорт. */
export const IMPORT_EXTENSIONS = ['md', 'markdown', 'txt', 'docx', 'fb2', 'zip'] as const;

export class ImportError extends Error {}

/** Строка-разделитель сцен: `***`, `* * *`, `---`, `###`, `⁂`, `§`. */
const SEPARATOR_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:#\s*){3,}|(?:~\s*){3,}|⁂|§)\s*$/;
const MD_HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
/** Заголовки в простом тексте: «Глава 1», «ГЛАВА ПЕРВАЯ», «Chapter 3. Name», «Пролог»… */
const TXT_CHAPTER_RE =
  /^(?:глава|chapter|пролог|эпилог|prologue|epilogue|интерлюдия|interlude)(?:[\s.:—–-].*)?$/i;
const TXT_VOLUME_RE = /^(?:часть|том|книга|part|volume|book)\s+\S.*$/i;
const TITLE_WORDS = 6;

function normalize(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ');
}

/** Название сцены без заголовка — начало первого абзаца. */
export function sceneTitleFrom(text: string, fallback: string): string {
  const first = text
    .split('\n')
    .map((l) => l.replace(/[*_`>#]/g, '').trim())
    .find(Boolean);
  if (!first) return fallback;
  const words = first.split(/\s+/);
  const head = words
    .slice(0, TITLE_WORDS)
    .join(' ')
    .replace(/[,;:—–-]+$/, '');
  return words.length > TITLE_WORDS ? `${head}…` : head;
}

function trimBlank(lines: string[]): string {
  return lines
    .join('\n')
    .replace(/^\s*\n/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Делит текст главы на сцены по строкам-разделителям. Пустые куски отбрасываются. */
function splitScenes(lines: string[], chapterTitle: string): ImportedScene[] {
  const parts: string[][] = [[]];
  for (const l of lines) {
    if (SEPARATOR_RE.test(l)) parts.push([]);
    else parts.at(-1)!.push(l);
  }
  return parts
    .map(trimBlank)
    .filter(Boolean)
    .map((text, i) => ({ title: sceneTitleFrom(text, `${chapterTitle} — ${i + 1}`), text }));
}

interface Heading {
  line: number;
  level: number;
  title: string;
}

/**
 * Строит книгу по заголовкам. Уровни заголовков отображаются так:
 * три уровня и больше — том, глава, сцена; два — глава и сцена; один — глава (сцены по разделителям).
 * Единственный заголовок верхнего уровня в самом начале — название книги.
 */
type Role = 'volume' | 'chapter' | 'scene' | 'text';

function buildFromHeadings(
  lines: string[],
  headings: Heading[],
  fixed?: (level: number) => Role,
): ImportedBook {
  const book: ImportedBook = { volumes: [] };
  let hs = headings;
  const top = Math.min(...hs.map((h) => h.level));
  const topCount = hs.filter((h) => h.level === top).length;
  const before = lines.slice(0, hs[0]!.line).some((l) => l.trim());
  if (!fixed && topCount === 1 && hs[0]!.level === top && !before && hs.length > 1) {
    book.title = hs[0]!.title;
    hs = hs.slice(1);
  }
  const levels = [...new Set(hs.map((h) => h.level))].sort((a, b) => a - b);
  const role = (level: number): Role => {
    if (fixed) return fixed(level);
    const i = levels.indexOf(level);
    if (levels.length >= 3) return i === 0 ? 'volume' : i === 1 ? 'chapter' : i === 2 ? 'scene' : 'text';
    if (levels.length === 2) {
      // Два уровня: «Часть/Том» над «Главой» — это тома и главы, иначе — главы и сцены.
      const upper = hs.filter((h) => h.level === levels[0]);
      const lower = hs.filter((h) => h.level === levels[1]);
      const volumes =
        upper.every((h) => TXT_VOLUME_RE.test(h.title)) || lower.every((h) => TXT_CHAPTER_RE.test(h.title));
      if (volumes) return i === 0 ? 'volume' : 'chapter';
      return i === 0 ? 'chapter' : 'scene';
    }
    return 'chapter';
  };

  let volume: ImportedVolume | undefined;
  let chapter: { title: string; scenes: ImportedScene[]; body: string[] } | undefined;
  let scene: { title: string; body: string[] } | undefined;

  const closeScene = (): void => {
    if (!chapter || !scene) return;
    const text = trimBlank(scene.body);
    chapter.scenes.push({ title: scene.title, text });
    scene = undefined;
  };
  const closeChapter = (): void => {
    if (!chapter) return;
    closeScene();
    // Текст до первого заголовка сцены (или вся глава без подзаголовков) делится по разделителям.
    const lead = splitScenes(chapter.body, chapter.title);
    const scenes = [...lead, ...chapter.scenes];
    if (!volume) {
      volume = { chapters: [] };
      book.volumes.push(volume);
    }
    volume.chapters.push({ title: chapter.title, scenes });
    chapter = undefined;
  };
  const ensureChapter = (title: string): void => {
    if (!chapter) chapter = { title, scenes: [], body: [] };
  };

  // Текст до первого заголовка — отдельная глава без названия (например, эпиграф или вступление).
  const preface = lines.slice(0, hs[0]?.line ?? lines.length);
  if (preface.some((l) => l.trim() && !MD_HEADING_RE.test(l))) {
    chapter = { title: '', scenes: [], body: preface.filter((l) => !MD_HEADING_RE.test(l)) };
  }

  hs.forEach((h, idx) => {
    const end = hs[idx + 1]?.line ?? lines.length;
    const body = lines.slice(h.line + 1, end);
    switch (role(h.level)) {
      case 'volume':
        closeChapter();
        volume = { title: h.title, chapters: [] };
        book.volumes.push(volume);
        if (body.some((l) => l.trim())) chapter = { title: h.title, scenes: [], body };
        break;
      case 'chapter':
        closeChapter();
        chapter = { title: h.title, scenes: [], body };
        break;
      case 'scene':
        ensureChapter(h.title);
        closeScene();
        scene = { title: h.title, body };
        break;
      default:
        // Заголовки глубже сцены остаются в тексте как есть.
        if (scene) scene.body.push(lines[h.line]!, ...body);
        else {
          ensureChapter(h.title);
          chapter!.body.push(lines[h.line]!, ...body);
        }
    }
  });
  closeChapter();
  for (const v of book.volumes) {
    v.chapters = v.chapters.filter((c) => c.scenes.length > 0);
    for (const c of v.chapters) if (!c.title) c.title = c.scenes[0]!.title;
  }
  book.volumes = book.volumes.filter((v) => v.chapters.length > 0);
  return book;
}

/** Markdown: заголовки `#` задают тома, главы и сцены (см. `buildFromHeadings`). */
export function parseMarkdownBook(source: string): ImportedBook {
  const lines = normalize(source).split('\n');
  const headings: Heading[] = [];
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) return;
    const m = MD_HEADING_RE.exec(l);
    if (m) headings.push({ line: i, level: m[1]!.length, title: m[2]!.trim() });
  });
  if (headings.length === 0) return parsePlainBook(source);
  return buildFromHeadings(lines, headings);
}

/** Простой текст: строки «Часть …» и «Глава …» (или Chapter, Пролог, Эпилог) — заголовки; `***` — новая сцена. */
export function parsePlainBook(source: string): ImportedBook {
  const lines = normalize(source).split('\n');
  const headings: Heading[] = [];
  lines.forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.length > 80) return;
    // Заголовок стоит отдельной строкой: до и после — пустая строка (или край текста).
    const blankAround = !lines[i - 1]?.trim() && !lines[i + 1]?.trim();
    if (TXT_VOLUME_RE.test(l) && (blankAround || l.split(/\s+/).length <= 4))
      headings.push({ line: i, level: 1, title: l });
    else if (TXT_CHAPTER_RE.test(l) && (blankAround || l.split(/\s+/).length <= 6))
      headings.push({ line: i, level: 2, title: l });
  });
  if (headings.length === 0) {
    const scenes = splitScenes(lines, '');
    if (scenes.length === 0) return { volumes: [] };
    return { volumes: [{ chapters: [{ title: scenes[0]!.title, scenes }] }] };
  }
  // В простом тексте «сцен с заголовками» нет: главы делятся только разделителями.
  return buildFromHeadings(lines, headings, (level) => (level === 1 ? 'volume' : 'chapter'));
}

// ---------- DOCX ----------

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#')
      return String.fromCodePoint(
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
      );
    return XML_ENTITIES[e] ?? m;
  });
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]!) : undefined;
}

/** Включено ли свойство (`<w:i/>`, `<w:i w:val="true"/>`, но не `w:val="0"`). */
function flag(rPr: string, name: string): boolean {
  const m = new RegExp(`<w:${name}(?:\\s[^>]*)?/?>`).exec(rPr);
  if (!m) return false;
  const v = attr(m[0], 'w:val');
  return v === undefined || !/^(0|false|off|none)$/i.test(v);
}

/** Уровень заголовка по стилям документа: styleId → 1…6 (Title — 0). */
function headingStyles(stylesXml: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of stylesXml.matchAll(/<w:style\b[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const id = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'w:styleId');
    if (!id) continue;
    const nameTag = /<w:name\b[^>]*>/.exec(m[1]!)?.[0];
    const name = (nameTag && attr(nameTag, 'w:val'))?.toLowerCase() ?? '';
    const outline = /<w:outlineLvl\b[^>]*>/.exec(m[1]!)?.[0];
    const lvl = outline ? Number(attr(outline, 'w:val')) : NaN;
    const named = /^(?:heading|заголовок)\s*(\d)$/.exec(name);
    if (named) out.set(id, Number(named[1]));
    else if (name === 'title') out.set(id, 0);
    else if (Number.isInteger(lvl) && lvl >= 0 && lvl < 6) out.set(id, lvl + 1);
  }
  return out;
}

/** Абзацы документа Word в Markdown: заголовки → `#`, курсив → `*`, жирный → `**`. */
export function docxToMarkdown(documentXml: string, stylesXml = ''): string {
  const styles = headingStyles(stylesXml);
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(documentXml)?.[1] ?? documentXml;
  const paras = [...body.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)].map((m) => m[1] ?? '');
  const out: string[] = [];
  // Стиль «Название» (Title) — название книги (`#`), тогда заголовки сдвигаются на уровень ниже.
  const titleIds = new Set([...styles.entries()].filter(([, l]) => l === 0).map(([id]) => id));
  const styleOf = (p: string): string | undefined => {
    const tag = /<w:pStyle\b[^>]*>/.exec(/<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(p)?.[1] ?? '')?.[0];
    return tag ? attr(tag, 'w:val') : undefined;
  };
  const isTitle = (id: string | undefined): boolean => !!id && (titleIds.has(id) || /^title$/i.test(id));
  const shift = paras.some((p) => isTitle(styleOf(p))) ? 1 : 0;
  for (const p of paras) {
    const pPr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(p)?.[1] ?? '';
    const styleTag = /<w:pStyle\b[^>]*>/.exec(pPr)?.[0];
    const styleId = styleTag ? attr(styleTag, 'w:val') : undefined;
    const outlineTag = /<w:outlineLvl\b[^>]*>/.exec(pPr)?.[0];
    let level = styleId ? styles.get(styleId) : undefined;
    if (level === undefined && styleId) {
      const m = /^(?:heading|заголовок)\s*(\d)$/i.exec(styleId);
      if (m) level = Number(m[1]);
    }
    if (level === undefined && outlineTag) {
      const l = Number(attr(outlineTag, 'w:val'));
      if (Number.isInteger(l) && l < 6) level = l + 1;
    }
    if (isTitle(styleId)) level = 1;
    else if (level) level = Math.min(6, level + shift);

    let text = '';
    let cur: { i: boolean; b: boolean; s: string } | undefined;
    const runs: { i: boolean; b: boolean; s: string }[] = [];
    for (const rm of p.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
      const r = rm[1]!;
      const rPr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(r)?.[1] ?? '';
      const i = flag(rPr, 'i');
      const b = flag(rPr, 'b');
      let s = '';
      for (const tm of r.matchAll(
        /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\b[^>]*\/>|<w:noBreakHyphen\s*\/>/g,
      )) {
        if (tm[0].startsWith('<w:tab')) s += '\t';
        else if (tm[0].startsWith('<w:br')) s += '\n';
        else if (tm[0].startsWith('<w:noBreakHyphen')) s += '-';
        else s += decodeXml(tm[1] ?? '');
      }
      if (!s) continue;
      if (cur && cur.i === i && cur.b === b) cur.s += s;
      else runs.push((cur = { i, b, s }));
    }
    for (const r of runs) {
      // Пробелы выносим за пределы разметки, иначе Markdown её не распознает.
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.s)!;
      const mark = level ? '' : r.b && r.i ? '***' : r.b ? '**' : r.i ? '*' : '';
      text += m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : r.s;
    }
    text = text.replace(/[ \t]+$/g, '');
    if (level) out.push('', `${'#'.repeat(level)} ${text.replace(/\s+/g, ' ').trim()}`, '');
    else out.push(text, '');
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function parseDocxBook(bytes: Uint8Array): Promise<ImportedBook> {
  let files: Map<string, Uint8Array>;
  try {
    files = await readZip(bytes);
  } catch (e) {
    throw new ImportError(`Файл .docx повреждён: ${(e as Error).message}`);
  }
  const doc = files.get('word/document.xml');
  if (!doc) throw new ImportError('В файле нет word/document.xml — это не документ Word');
  const dec = new TextDecoder();
  const styles = files.get('word/styles.xml');
  const md = docxToMarkdown(dec.decode(doc), styles ? dec.decode(styles) : '');
  return parseMarkdownBook(md);
}

/** FB2 или FB2 в ZIP (`.fb2.zip`). */
export async function parseFb2Book(bytes: Uint8Array): Promise<ImportedBook> {
  let data = bytes;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let files: Map<string, Uint8Array>;
    try {
      files = await readZip(bytes);
    } catch (e) {
      throw new ImportError(`Архив .fb2.zip повреждён: ${(e as Error).message}`);
    }
    const entry = [...files.entries()].find(([name]) => /\.fb2$/i.test(name));
    if (!entry) throw new ImportError('В архиве нет файла .fb2');
    data = entry[1];
  }
  const xml = decodeFb2(data);
  if (!/<FictionBook\b/.test(xml)) throw new ImportError('Это не книга FB2: нет элемента FictionBook');
  const { title, markdown } = parseFb2Xml(xml);
  const book = parseMarkdownBook(markdown);
  if (title && !book.title) book.title = title;
  return book;
}

export function importFormatOf(fileName: string): ImportFormat | undefined {
  if (/\.fb2(?:\.zip)?$/i.test(fileName)) return 'fb2';
  const ext = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase();
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'txt' || ext === 'text') return 'txt';
  if (ext === 'docx') return 'docx';
  return undefined;
}

/** Разбирает файл по расширению. */
export async function parseImport(fileName: string, bytes: Uint8Array): Promise<ImportedBook> {
  const format = importFormatOf(fileName);
  if (!format) throw new ImportError(`Формат файла не поддерживается: ${fileName}`);
  if (format === 'docx') return parseDocxBook(bytes);
  if (format === 'fb2') return parseFb2Book(bytes);
  const text = new TextDecoder().decode(bytes);
  return format === 'md' ? parseMarkdownBook(text) : parsePlainBook(text);
}

export interface ImportSummary {
  volumes: number;
  chapters: number;
  scenes: number;
  words?: number;
}

export function summarizeImport(book: ImportedBook): ImportSummary {
  const chapters = book.volumes.flatMap((v) => v.chapters);
  return {
    volumes: book.volumes.length,
    chapters: chapters.length,
    scenes: chapters.reduce((n, c) => n + c.scenes.length, 0),
  };
}

export interface ApplyImportOptions {
  /** Куда класть главы без тома. По умолчанию — новый том с названием `volumeTitle`. */
  volumeId?: string;
  /** Название нового тома (если `volumeId` не задан). */
  volumeTitle: string;
}

export interface ApplyImportResult {
  volumes: VolumeNode[];
  chapters: ChapterNode[];
  sceneIds: string[];
}

/**
 * Записывает разобранную книгу в проект: новые тома, главы и сцены добавляются в конец,
 * существующее не меняется.
 */
export async function applyImport(
  project: Project,
  book: ImportedBook,
  opts: ApplyImportOptions,
): Promise<ApplyImportResult> {
  const res: ApplyImportResult = { volumes: [], chapters: [], sceneIds: [] };
  let defaultVolume = opts.volumeId ? project.meta.volumes.find((v) => v.id === opts.volumeId) : undefined;
  for (const v of book.volumes) {
    let target: VolumeNode;
    if (v.title) {
      target = await project.createVolume(v.title);
      res.volumes.push(target);
    } else {
      if (!defaultVolume) {
        defaultVolume = await project.createVolume(book.title || opts.volumeTitle);
        res.volumes.push(defaultVolume);
      }
      target = defaultVolume;
    }
    for (const c of v.chapters) {
      const ch = await project.createChapter(target.id, c.title);
      res.chapters.push(ch);
      for (const s of c.scenes) {
        const scene = await project.createScene(ch.id, {
          title: s.title,
          text: s.text ? `${s.text}\n` : '',
          status: s.text ? 'draft' : 'idea',
        });
        res.sceneIds.push(scene.id);
      }
    }
  }
  return res;
}

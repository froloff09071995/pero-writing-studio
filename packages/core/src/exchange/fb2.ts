import type { ExportBook, ExportOptions } from './export.js';
import { escapeXml, inlineRuns, splitParagraphs } from './export.js';
import { decodeXml } from './import.js';

/**
 * FictionBook 2 — основной формат электронных книг в русскоязычном самиздате
 * (Author.Today, Литнет, ЛитРес). Разметка простая: вложенные `<section>` с `<title>`,
 * абзацы `<p>`, курсив `<emphasis>`, жирный `<strong>`.
 */
export const FB2_NS = 'http://www.gribuser.ru/xml/fictionbook/2.0';

const SEP = '* * *';

function fb2Inline(p: string): string {
  return inlineRuns(p)
    .map((r) => {
      let h = escapeXml(r.text);
      if (r.italic) h = `<emphasis>${h}</emphasis>`;
      if (r.bold) h = `<strong>${h}</strong>`;
      return h;
    })
    .join('');
}

/** Абзац FB2: перевод строки внутри абзаца FB2 не поддерживает — каждая строка становится абзацем. */
function fb2Paras(p: string): string[] {
  return p
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<p>${fb2Inline(l)}</p>`);
}

function fb2Title(text: string): string {
  return `<title><p>${escapeXml(text)}</p></title>`;
}

/** Простой стабильный хеш для идентификатора документа (FNV-1a). */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

export interface Fb2Options extends ExportOptions {
  /** Автор книги: «Имя Фамилия» или псевдоним. Поле в FB2 обязательно; пусто — пустой `<nickname>`. */
  author?: string;
}

function authorXml(name: string | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '<author><nickname></nickname></author>';
  if (parts.length === 1) return `<author><nickname>${escapeXml(parts[0]!)}</nickname></author>`;
  const last = parts.pop()!;
  return `<author><first-name>${escapeXml(parts.join(' '))}</first-name><last-name>${escapeXml(last)}</last-name></author>`;
}

/** Книга → FB2 (UTF-8). Тома — секции верхнего уровня, если томов больше одного. */
export function exportFb2(book: ExportBook, opts: Fb2Options = {}): string {
  const vt = opts.volumeTitles ?? book.volumes.length > 1;
  const chapterXml = (c: ExportBook['volumes'][number]['chapters'][number]): string => {
    const parts: string[] = [fb2Title(c.title)];
    c.scenes.forEach((s, i) => {
      if (opts.sceneTitles) {
        const body = splitParagraphs(s.text).flatMap(fb2Paras);
        parts.push(`<section>${fb2Title(s.title)}${body.length ? body.join('') : '<empty-line/>'}</section>`);
        return;
      }
      if (i > 0) parts.push(`<subtitle>${SEP}</subtitle>`);
      for (const p of splitParagraphs(s.text)) parts.push(...fb2Paras(p));
    });
    // Секция с подсекциями не может содержать абзацы до них — в режиме названий сцен там только заголовок.
    if (parts.length === 1) parts.push('<empty-line/>');
    return `<section>${parts.join('\n')}</section>`;
  };
  const sections = book.volumes.map((v) =>
    vt
      ? `<section>${fb2Title(v.title)}\n${v.chapters.map(chapterXml).join('\n')}</section>`
      : v.chapters.map(chapterXml).join('\n'),
  );
  const lang = escapeXml(book.language || 'ru');
  const date = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const author = authorXml(opts.author);
  return `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="${FB2_NS}" xmlns:l="http://www.w3.org/1999/xlink">
<description>
<title-info><genre>prose</genre>${author}<book-title>${escapeXml(book.title)}</book-title><lang>${lang}</lang></title-info>
<document-info>${author}<program-used>Перо</program-used><date value="${date}">${date}</date><id>pero-${hash(book.title)}</id><version>1.0</version></document-info>
</description>
<body>
${fb2Title(book.title)}
${sections.join('\n')}
</body>
</FictionBook>
`;
}

// ---------- Импорт ----------

/** Встроенная разметка FB2 → Markdown: emphasis → `*`, strong → `**`, прочие теги снимаются. */
function inlineToMd(xml: string): string {
  return decodeXml(
    xml
      .replace(/<emphasis\b[^>]*>([\s\S]*?)<\/emphasis>/g, (_, t: string) => wrap(t, '*'))
      .replace(/<strong\b[^>]*>([\s\S]*?)<\/strong>/g, (_, t: string) => wrap(t, '**'))
      .replace(/<[^>]+>/g, ''),
  ).replace(/\s+/g, ' ');
}

function wrap(t: string, mark: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(t)!;
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : t;
}

const BLOCK_RE =
  /<(section|title|subtitle|p|empty-line|v|epigraph|cite|poem|stanza|text-author|image|table)\b([^>]*?)(\/?)>|<\/(section|title|epigraph|cite|poem|stanza)>/g;

/**
 * Тело FB2 → Markdown. Глубина секции задаёт уровень заголовка (`#` — название книги),
 * подзаголовок «* * *» — разделитель сцен, остальные подзаголовки — абзацы.
 */
export function fb2BodyToMarkdown(body: string, bookTitle?: string): string {
  const out: string[] = [];
  if (bookTitle) out.push(`# ${bookTitle}`, '');
  let depth = 0;
  let inTitle = false;
  let titleParts: string[] = [];
  // Новая секция без заголовка — новая сцена: перед её первым абзацем ставим разделитель.
  let sectionStart = false;
  let lastHeading = true;
  BLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BLOCK_RE.exec(body))) {
    const [, open, , selfClose, close] = m;
    if (close) {
      if (close === 'section') depth = Math.max(0, depth - 1);
      if (close === 'title' && inTitle) {
        inTitle = false;
        const title = titleParts.join(' ').replace(/\s+/g, ' ').trim();
        // Заголовок самого тела (вне секций) — название книги, если его ещё нет.
        if (depth === 0) {
          if (!bookTitle && title) out.unshift(`# ${title}`, '');
        } else if (title) {
          out.push(`${'#'.repeat(Math.min(6, depth + 1))} ${title}`, '');
          lastHeading = true;
        }
        sectionStart = false;
      }
      continue;
    }
    if (open === 'section') {
      if (selfClose) continue;
      depth++;
      sectionStart = true;
      continue;
    }
    if (open === 'title') {
      if (selfClose) continue;
      inTitle = true;
      titleParts = [];
      continue;
    }
    if (open === 'empty-line' || open === 'image' || selfClose) continue;
    if (open === 'p' || open === 'v' || open === 'subtitle' || open === 'text-author') {
      const end = body.indexOf(`</${open}>`, BLOCK_RE.lastIndex);
      if (end < 0) continue;
      const text = inlineToMd(body.slice(BLOCK_RE.lastIndex, end)).trim();
      BLOCK_RE.lastIndex = end + open.length + 3;
      if (inTitle) {
        titleParts.push(text.replace(/[*]/g, ''));
        continue;
      }
      if (!text) continue;
      if (sectionStart && !lastHeading) out.push('* * *', '');
      sectionStart = false;
      lastHeading = false;
      if (open === 'subtitle' && /^[\s*⁂~#-]+$/.test(text)) out.push('* * *', '');
      else out.push(text, '');
    }
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Кодировка из XML-декларации (FB2 бывают в windows-1251). */
export function decodeFb2(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 200));
  const enc = /encoding=["']([\w-]+)["']/i.exec(head)?.[1]?.toLowerCase() ?? 'utf-8';
  try {
    return new TextDecoder(enc).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

export interface Fb2Parsed {
  title?: string;
  markdown: string;
}

/** FB2 → Markdown основного тела (тела примечаний `name="notes"` пропускаются). */
export function parseFb2Xml(xml: string): Fb2Parsed {
  const titleInfo = /<title-info>([\s\S]*?)<\/title-info>/.exec(xml)?.[1] ?? '';
  const rawTitle = /<book-title>([\s\S]*?)<\/book-title>/.exec(titleInfo)?.[1];
  const title = rawTitle ? decodeXml(rawTitle.replace(/<[^>]+>/g, '')).trim() || undefined : undefined;
  const bodies = [...xml.matchAll(/<body\b([^>]*)>([\s\S]*?)<\/body>/g)];
  const main =
    bodies.find((b) => !/\bname\s*=\s*["'](?:notes|comments|footnotes)["']/.test(b[1]!)) ?? bodies[0];
  if (!main) return { title, markdown: '' };
  return { title, markdown: fb2BodyToMarkdown(main[2]!, title) };
}

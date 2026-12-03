import type { Project } from '../io/project.js';
import { exportFb2 } from './fb2.js';
import { writeZip } from './zip.js';

export type ExportFormat = 'md' | 'txt' | 'docx' | 'epub' | 'fb2';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['md', 'txt', 'docx', 'epub', 'fb2'];

export interface ExportScene {
  id: string;
  title: string;
  text: string;
}
export interface ExportChapter {
  id: string;
  title: string;
  scenes: ExportScene[];
}
export interface ExportVolume {
  id: string;
  title: string;
  chapters: ExportChapter[];
}
export interface ExportBook {
  title: string;
  language: string;
  volumes: ExportVolume[];
}

export interface ExportOptions {
  /**
   * Что выгружать: ID томов, глав и сцен. Сцена попадает в выгрузку, если выбрана она сама,
   * её глава или её том. Пусто или не задано — вся рукопись.
   */
  ids?: string[];
  /** Заголовки сцен в тексте. По умолчанию — нет: сцены разделяются `* * *`. */
  sceneTitles?: boolean;
  /** Заголовки томов. По умолчанию — только если в выгрузке больше одного тома. */
  volumeTitles?: boolean;
  /** Время для метаданных EPUB (`dcterms:modified`) и FB2. */
  now?: Date;
  /** Автор для метаданных FB2. По умолчанию — `settings.author` проекта. */
  author?: string;
  /**
   * Выгрузить перевод: тексты и названия сцен на другом языке (см. `loadTranslations`).
   * Сцены без перевода выгружаются в оригинале.
   */
  translation?: ExportTranslation;
}

export interface ExportTranslation {
  lang: string;
  scenes: ReadonlyMap<string, { title?: string; text: string }>;
  /** Название книги в переводе. */
  title?: string;
}

export interface ExportResult {
  format: ExportFormat;
  /** Расширение файла без точки. */
  ext: string;
  mime: string;
  data: Uint8Array;
  scenes: number;
}

/** Рукопись (или её часть) в порядке структуры проекта. */
export function collectBook(project: Project, ids?: string[], translation?: ExportTranslation): ExportBook {
  const pick = ids && ids.length ? new Set(ids) : undefined;
  const volumes: ExportVolume[] = [];
  for (const v of project.meta.volumes) {
    const chapters: ExportChapter[] = [];
    for (const c of v.chapters) {
      const whole = !pick || pick.has(v.id) || pick.has(c.id);
      const scenes: ExportScene[] = [];
      for (const id of c.scenes) {
        const s = project.scenes.get(id);
        if (!s || (!whole && !pick!.has(id))) continue;
        const tr = translation?.scenes.get(id);
        scenes.push({ id, title: tr?.title || s.title, text: tr ? tr.text : s.text });
      }
      if (scenes.length) chapters.push({ id: c.id, title: c.title, scenes });
    }
    if (chapters.length) volumes.push({ id: v.id, title: v.title, chapters });
  }
  return {
    title: translation?.title || project.meta.title,
    language: translation?.lang || project.meta.settings.language || 'ru',
    volumes,
  };
}

// ---------- Разметка внутри абзаца ----------

export interface Run {
  text: string;
  italic: boolean;
  bold: boolean;
}

/** Абзацы сцены: разделены пустой строкой; одиночный перевод строки — разрыв внутри абзаца. */
export function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.replace(/^#{1,6}\s+/, '').trimEnd())
        .join('\n')
        .trim(),
    )
    .filter(Boolean);
}

/** Курсив и жирный Markdown (`*`, `_`, `**`, `__`, `***`) → отрезки с признаками. */
export function inlineRuns(p: string): Run[] {
  const runs: Run[] = [];
  let italic = false;
  let bold = false;
  let buf = '';
  const flush = (): void => {
    if (!buf) return;
    const last = runs.at(-1);
    if (last && last.italic === italic && last.bold === bold) last.text += buf;
    else runs.push({ text: buf, italic, bold });
    buf = '';
  };
  for (let i = 0; i < p.length;) {
    const ch = p[i]!;
    if (ch === '\\' && i + 1 < p.length && /[*_\\]/.test(p[i + 1]!)) {
      buf += p[i + 1];
      i += 2;
      continue;
    }
    if (ch === '*' || ch === '_') {
      let n = 1;
      while (p[i + n] === ch && n < 3) n++;
      const prev = p[i - 1] ?? ' ';
      const next = p[i + n] ?? ' ';
      // `_` внутри слова (snake_case) — не разметка.
      const inWord = ch === '_' && /[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next);
      const opens = !/\s/.test(next);
      const closes = !/\s/.test(prev);
      const wantsBold = n >= 2;
      const wantsItalic = n === 1 || n === 3;
      const canClose = closes && (!wantsBold || bold) && (!wantsItalic || italic);
      const canOpen = opens && (!wantsBold || !bold) && (!wantsItalic || !italic);
      if (!inWord && (canClose || canOpen)) {
        flush();
        if (wantsBold) bold = !bold;
        if (wantsItalic) italic = !italic;
        i += n;
        continue;
      }
      buf += p.slice(i, i + n);
      i += n;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  return runs;
}

export function stripInline(p: string): string {
  return inlineRuns(p)
    .map((r) => r.text)
    .join('');
}

const SEP = '* * *';

function volumeTitlesOn(book: ExportBook, opts: ExportOptions): boolean {
  return opts.volumeTitles ?? book.volumes.length > 1;
}

// ---------- Markdown и текст ----------

export function exportMarkdown(book: ExportBook, opts: ExportOptions = {}): string {
  const out: string[] = [`# ${book.title}`, ''];
  const vt = volumeTitlesOn(book, opts);
  for (const v of book.volumes) {
    if (vt) out.push(`## ${v.title}`, '');
    for (const c of v.chapters) {
      out.push(`${vt ? '###' : '##'} ${c.title}`, '');
      c.scenes.forEach((s, i) => {
        if (opts.sceneTitles) out.push(`${vt ? '####' : '###'} ${s.title}`, '');
        else if (i > 0) out.push(SEP, '');
        for (const p of splitParagraphs(s.text)) out.push(p, '');
      });
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

export function exportText(book: ExportBook, opts: ExportOptions = {}): string {
  const out: string[] = [book.title.toUpperCase(), '', ''];
  const vt = volumeTitlesOn(book, opts);
  for (const v of book.volumes) {
    if (vt) out.push(v.title.toUpperCase(), '', '');
    for (const c of v.chapters) {
      out.push(c.title, '');
      c.scenes.forEach((s, i) => {
        if (opts.sceneTitles) out.push(s.title, '');
        else if (i > 0) out.push(SEP, '');
        for (const p of splitParagraphs(s.text)) out.push(stripInline(p), '');
      });
      out.push('');
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

// ---------- XML ----------

export function escapeXml(s: string): string {
  return (
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // Управляющие символы недопустимы в XML 1.0.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  );
}

// ---------- DOCX ----------

function docxRuns(p: string): string {
  return inlineRuns(p)
    .map((r) => {
      const props = `${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}`;
      const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
      const parts = r.text.split('\n').map((t) => `<w:t xml:space="preserve">${escapeXml(t)}</w:t>`);
      return `<w:r>${rPr}${parts.join('<w:br/>')}</w:r>`;
    })
    .join('');
}

function docxPara(style: string | undefined, content: string): string {
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${pPr}${content}</w:p>`;
}

const DOCX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Georgia"/><w:sz w:val="24"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:ind w:firstLine="567"/><w:jc w:val="both"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:before="2400" w:after="1200"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:pageBreakBefore/><w:spacing w:before="1200" w:after="600"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:pageBreakBefore/><w:spacing w:before="600" w:after="360"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="240"/><w:ind w:firstLine="0"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Separator"><w:name w:val="Scene separator"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr></w:style>
</w:styles>
`;

export function exportDocx(book: ExportBook, opts: ExportOptions = {}): Uint8Array {
  const body: string[] = [docxPara('Title', docxRuns(book.title))];
  const vt = volumeTitlesOn(book, opts);
  const [chStyle, scStyle] = vt ? ['Heading2', 'Heading3'] : ['Heading1', 'Heading2'];
  for (const v of book.volumes) {
    if (vt) body.push(docxPara('Heading1', docxRuns(v.title)));
    for (const c of v.chapters) {
      body.push(docxPara(chStyle, docxRuns(c.title)));
      c.scenes.forEach((s, i) => {
        if (opts.sceneTitles) body.push(docxPara(scStyle, docxRuns(s.title)));
        else if (i > 0) body.push(docxPara('Separator', docxRuns(SEP)));
        for (const p of splitParagraphs(s.text)) body.push(docxPara(undefined, docxRuns(p)));
      });
    }
  }
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1418" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>
`;
  const lang = escapeXml(book.language);
  return writeZip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>
`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>
`,
    },
    {
      name: 'docProps/core.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(book.title)}</dc:title>${opts.author ? `<dc:creator>${escapeXml(opts.author)}</dc:creator>` : ''}<dc:language>${lang}</dc:language></cp:coreProperties>
`,
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>
`,
    },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: DOCX_STYLES },
  ]);
}

// ---------- EPUB 3 ----------

function htmlInline(p: string): string {
  return inlineRuns(p)
    .map((r) => {
      let h = escapeXml(r.text).replace(/\n/g, '<br/>');
      if (r.italic) h = `<em>${h}</em>`;
      if (r.bold) h = `<strong>${h}</strong>`;
      return h;
    })
    .join('');
}

function xhtml(lang: string, title: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${escapeXml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`;
}

const EPUB_CSS = `body { font-family: serif; line-height: 1.5; margin: 0 5%; }
h1, h2, h3 { text-align: center; font-weight: bold; page-break-after: avoid; }
h1.book { margin-top: 30%; font-size: 2em; }
h1 { margin: 2em 0 1em; }
h2 { margin: 1.5em 0 1em; }
h3 { text-align: left; margin: 1.5em 0 0.5em; }
p { margin: 0; text-indent: 1.5em; text-align: justify; }
p.sep { text-indent: 0; text-align: center; margin: 1em 0; }
`;

/** Простой стабильный хеш для идентификатора книги (FNV-1a). */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

export function exportEpub(book: ExportBook, opts: ExportOptions = {}): Uint8Array {
  const lang = escapeXml(book.language);
  const vt = volumeTitlesOn(book, opts);
  const files: { id: string; href: string; title: string; level: number; html: string }[] = [];
  files.push({
    id: 'title',
    href: 'title.xhtml',
    title: book.title,
    level: 0,
    html: xhtml(lang, book.title, `<h1 class="book">${escapeXml(book.title)}</h1>`),
  });
  let n = 0;
  for (const v of book.volumes) {
    if (vt) {
      const id = `v${++n}`;
      files.push({
        id,
        href: `${id}.xhtml`,
        title: v.title,
        level: 1,
        html: xhtml(lang, v.title, `<section epub:type="part"><h1>${escapeXml(v.title)}</h1></section>`),
      });
    }
    for (const c of v.chapters) {
      const id = `c${++n}`;
      const parts: string[] = [`<h${vt ? 2 : 1}>${escapeXml(c.title)}</h${vt ? 2 : 1}>`];
      c.scenes.forEach((s, i) => {
        if (opts.sceneTitles) parts.push(`<h3>${escapeXml(s.title)}</h3>`);
        else if (i > 0) parts.push(`<p class="sep">${SEP}</p>`);
        for (const p of splitParagraphs(s.text)) parts.push(`<p>${htmlInline(p)}</p>`);
      });
      files.push({
        id,
        href: `${id}.xhtml`,
        title: c.title,
        level: vt ? 2 : 1,
        html: xhtml(lang, c.title, `<section epub:type="chapter">\n${parts.join('\n')}\n</section>`),
      });
    }
  }

  // Оглавление: вложенный список (тома → главы).
  let toc = '<ol>';
  let open = false;
  for (const f of files.slice(1)) {
    const link = `<a href="${f.href}">${escapeXml(f.title)}</a>`;
    if (f.level === 1 && vt) {
      if (open) toc += '</ol></li>';
      toc += `<li>${link}<ol>`;
      open = true;
    } else toc += `<li>${link}</li>`;
  }
  if (open) toc += '</ol></li>';
  toc += '</ol>';
  // Пустой вложенный <ol> недопустим в EPUB — у тома всегда есть хотя бы одна глава (пустые тома отброшены).
  const nav = xhtml(
    lang,
    book.title,
    `<nav epub:type="toc" id="toc"><h1>${escapeXml(book.title)}</h1>${toc}</nav>`,
  );

  const modified = (opts.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const uid = `urn:pero:${hash(book.title)}`;
  const manifest = files
    .map((f) => `<item id="${f.id}" href="${f.href}" media-type="application/xhtml+xml"/>`)
    .join('\n    ');
  const spine = files.map((f) => `<itemref idref="${f.id}"/>`).join('\n    ');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">${uid}</dc:identifier>
    <dc:title>${escapeXml(book.title)}</dc:title>
    ${opts.author ? `<dc:creator>${escapeXml(opts.author)}</dc:creator>` : ''}
    <dc:language>${lang}</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
    ${manifest}
  </manifest>
  <spine>
    ${spine}
  </spine>
</package>
`;
  return writeZip([
    { name: 'mimetype', data: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>
`,
    },
    { name: 'OEBPS/content.opf', data: opf },
    { name: 'OEBPS/nav.xhtml', data: nav },
    { name: 'OEBPS/style.css', data: EPUB_CSS },
    ...files.map((f) => ({ name: `OEBPS/${f.href}`, data: f.html })),
  ]);
}

const MIME: Record<ExportFormat, string> = {
  md: 'text/markdown',
  txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  epub: 'application/epub+zip',
  fb2: 'application/x-fictionbook+xml',
};

/** Автор проекта из настроек (`settings.author`). */
export function projectAuthor(project: Project): string | undefined {
  const a = project.meta.settings.author;
  return typeof a === 'string' && a.trim() ? a.trim() : undefined;
}

/** Выгружает рукопись (или выбранные тома, главы и сцены) в нужном формате. */
export function exportProject(
  project: Project,
  format: ExportFormat,
  opts: ExportOptions = {},
): ExportResult {
  const book = collectBook(project, opts.ids, opts.translation);
  opts = { ...opts, author: opts.author?.trim() || projectAuthor(project) };
  const scenes = book.volumes.reduce((n, v) => n + v.chapters.reduce((m, c) => m + c.scenes.length, 0), 0);
  const enc = new TextEncoder();
  const data =
    format === 'md'
      ? enc.encode(exportMarkdown(book, opts))
      : format === 'txt'
        ? enc.encode(exportText(book, opts))
        : format === 'docx'
          ? exportDocx(book, opts)
          : format === 'epub'
            ? exportEpub(book, opts)
            : enc.encode(exportFb2(book, opts));
  return { format, ext: format, mime: MIME[format], data, scenes };
}

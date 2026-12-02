import { Document, isCollection, isMap, isScalar, parseDocument, type Node, type Pair } from 'yaml';
import { deepEqual } from '../util/equal.js';

/**
 * Markdown-файл с YAML frontmatter. Хранит исходный текст и YAML-документ,
 * чтобы при записи сохранить комментарии, порядок ключей, стиль списков и неизвестные поля.
 */
export interface MdFile {
  meta: Record<string, unknown>;
  body: string;
  /** Исходное содержимое файла: возвращается как есть, если ничего не менялось. */
  raw: string;
  /** Текст YAML между строками `---` (с переводами строк LF). */
  yaml: string;
  doc: Document | null;
  eol: '\n' | '\r\n';
}

export class FrontmatterError extends Error {}

const OPEN_RE = /^---[ \t]*\r?\n/;
const CLOSE_RE = /^---[ \t]*(?:\r?\n|$)/m;
const STRINGIFY = { lineWidth: 0, flowCollectionPadding: false } as const;

export function parseMd(content: string): MdFile {
  const eol: MdFile['eol'] = content.includes('\r\n') ? '\r\n' : '\n';
  const open = OPEN_RE.exec(content);
  if (!open) return { meta: {}, body: content, raw: content, yaml: '', doc: null, eol };

  const rest = content.slice(open[0].length);
  // Закрывающая черта может стоять сразу (пустой frontmatter) или на отдельной строке.
  const close = CLOSE_RE.exec(rest);
  if (!close) throw new FrontmatterError('Не найдена закрывающая строка --- у frontmatter');
  // YAML храним с переводами строк LF: так смещения узлов совпадают с текстом при точечной правке.
  const yamlText = rest.slice(0, close.index).replace(/\r\n/g, '\n');
  const body = rest.slice(close.index + close[0].length);

  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) {
    throw new FrontmatterError(`Ошибка YAML: ${doc.errors[0]!.message}`);
  }
  const js: unknown = doc.toJS() ?? {};
  if (typeof js !== 'object' || Array.isArray(js) || js === null) {
    throw new FrontmatterError('Frontmatter должен быть набором полей «ключ: значение»');
  }
  return { meta: js as Record<string, unknown>, body, raw: content, yaml: yamlText, doc, eol };
}

/**
 * Собирает файл из метаданных и тела. Если передан предыдущий разбор, правятся только
 * изменившиеся ключи — остальное (комментарии, выравнивание, порядок, неизвестные поля)
 * остаётся байт в байт. Ключи со значением `undefined` удаляются.
 */
export function serializeMd(meta: Record<string, unknown>, body: string, prev?: MdFile): string {
  const clean = dropUndefined(meta);
  if (prev && prev.body === body && deepEqual(clean, prev.meta)) return prev.raw;

  const eol = prev?.eol ?? '\n';
  let yamlText: string;
  if (Object.keys(clean).length === 0) {
    yamlText = '';
  } else if (prev?.doc) {
    yamlText = patchYaml(prev, clean) ?? rebuildYaml(prev, clean);
  } else {
    yamlText = Object.entries(clean)
      .map(([k, v]) => entryText(k, v))
      .join('');
  }
  if (eol === '\r\n') yamlText = yamlText.replace(/\r?\n/g, '\r\n');
  return `---${eol}${yamlText}---${eol}${body}`;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

/**
 * Точечная правка текста YAML: заменяются только значения изменившихся ключей.
 * Возвращает `undefined`, если правку не удалось сделать безопасно (тогда — полная пересборка).
 */
function patchYaml(prev: MdFile, clean: Record<string, unknown>): string | undefined {
  const doc = prev.doc!;
  const src = prev.yaml;
  if (!isMap(doc.contents)) return undefined;
  const pairs = doc.contents.items as Pair<Node, Node | null>[];
  const find = (key: string): Pair<Node, Node | null> | undefined =>
    pairs.find((p) => isScalar(p.key) && p.key.value === key);

  const edits: Edit[] = [];
  let appended = '';

  for (const key of Object.keys(prev.meta)) {
    if (key in clean) continue;
    const pair = find(key);
    const start = pair?.key?.range?.[0];
    const end = pair?.value?.range?.[2] ?? pair?.key?.range?.[2];
    if (start === undefined || end === undefined) return undefined;
    // Удаляем строки целиком: от начала строки ключа до конца строки значения.
    const lineStart = src.lastIndexOf('\n', start - 1) + 1;
    const nl = src.indexOf('\n', Math.max(end - 1, start));
    edits.push({ start: lineStart, end: nl < 0 ? src.length : nl + 1, text: '' });
  }

  for (const [key, value] of Object.entries(clean)) {
    if (key in prev.meta && deepEqual(prev.meta[key], value)) continue;
    if (!(key in prev.meta)) {
      appended += entryText(key, value);
      continue;
    }
    const v = find(key)?.value;
    const range = v?.range;
    if (!v || !range) return undefined;
    const oldInline = isScalar(v) || (isCollection(v) && v.flow);
    if (!oldInline) return undefined;
    const text = inlineValue(value);
    if (text === undefined) return undefined;
    edits.push({ start: range[0], end: range[1], text });
  }

  let out = src;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  if (appended) {
    if (out.length > 0 && !out.endsWith('\n')) out += '\n';
    out += appended;
  }

  // Контроль: результат обязан разбираться ровно в нужные метаданные.
  const check = parseDocument(out);
  if (check.errors.length > 0 || !deepEqual(check.toJS() ?? {}, clean)) return undefined;
  return out;
}

/** Запасной путь: пересборка через YAML-документ (комментарии сохраняются, выравнивание — нет). */
function rebuildYaml(prev: MdFile, clean: Record<string, unknown>): string {
  const doc = prev.doc!.clone();
  if (!doc.contents) doc.contents = doc.createNode({});
  for (const key of Object.keys(prev.meta)) if (!(key in clean)) doc.delete(key);
  for (const [key, value] of Object.entries(clean)) {
    if (key in prev.meta && deepEqual(prev.meta[key], value)) continue;
    const old = doc.get(key, true);
    if (isScalar(old) && (typeof value !== 'object' || value === null)) {
      old.value = value;
      continue;
    }
    const node = doc.createNode(value);
    if (isCollection(node)) node.flow = isCollection(old) ? Boolean(old.flow) : isPrimitiveList(value);
    doc.set(key, node);
  }
  return doc.toString(STRINGIFY);
}

/** Значение в одну строку (скаляр или список простых значений), либо `undefined`. */
function inlineValue(value: unknown): string | undefined {
  const doc = new Document(value);
  if (isCollection(doc.contents)) {
    if (!isPrimitiveList(value)) return undefined;
    doc.contents.flow = true;
  }
  const text = doc.toString(STRINGIFY).replace(/\n$/, '');
  return text.includes('\n') ? undefined : text;
}

/** Строка(и) `key: value` для нового ключа. Списки простых значений — в одну строку. */
function entryText(key: string, value: unknown): string {
  const doc = new Document({});
  const node = doc.createNode(value);
  if (isCollection(node)) node.flow = isPrimitiveList(value);
  doc.set(key, node);
  return doc.toString(STRINGIFY);
}

function dropUndefined(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) if (v !== undefined) out[k] = v;
  return out;
}

function isPrimitiveList(v: unknown): boolean {
  return Array.isArray(v) && v.every((x) => x === null || ['string', 'number', 'boolean'].includes(typeof x));
}

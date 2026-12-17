import { CRAFT_GUIDE_MD } from './craft-guide.gen.js';

/**
 * Руководство по ремеслу писателя (лор, сюжет, сцены, персонажи, приёмы, авторы) для помощника.
 * Источник — docs/research/writing-craft.md. В системную инструкцию идёт короткая памятка и
 * список тем, полный текст темы помощник читает инструментом `get_craft_guide`.
 */

export interface CraftTopic {
  /** «2» — раздел целиком, «2.8» — подраздел. */
  id: string;
  title: string;
}

interface Section extends CraftTopic {
  body: string;
}

/** Разделы для помощника: 1–6 — темы, 7 — памятка; 8 (идеи для разработки «Пера») не нужен. */
const TOPIC_SECTIONS = new Set(['1', '2', '3', '4', '5', '6']);
const MEMO_SECTION = '7';

const H2 = /^## (\d+)\. (.+)$/;
const H3 = /^### (\d+\.\d+)\. (.+)$/;

/** Списки источников и разделители помощнику не нужны: только место в контексте. */
function tidy(lines: string[]): string {
  return lines
    .filter((l) => !/^(Источники|Источники к разделу):/.test(l) && l.trim() !== '---')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parse(md: string): Section[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: Section[] = [];
  let h2: { id: string; title: string; start: number } | undefined;
  let h3: { id: string; title: string; start: number } | undefined;
  const closeH3 = (end: number) => {
    if (h3) out.push({ id: h3.id, title: h3.title, body: tidy(lines.slice(h3.start, end)) });
    h3 = undefined;
  };
  const closeH2 = (end: number) => {
    closeH3(end);
    if (h2) out.push({ id: h2.id, title: h2.title, body: tidy(lines.slice(h2.start, end)) });
    h2 = undefined;
  };
  lines.forEach((line, i) => {
    const m2 = H2.exec(line);
    if (m2) {
      closeH2(i);
      h2 = { id: m2[1]!, title: m2[2]!.trim(), start: i };
      return;
    }
    const m3 = H3.exec(line);
    if (m3 && h2) {
      closeH3(i);
      h3 = { id: m3[1]!, title: m3[2]!.trim(), start: i };
    }
  });
  closeH2(lines.length);
  return out;
}

const SECTIONS = parse(CRAFT_GUIDE_MD);
const isTopic = (id: string) => TOPIC_SECTIONS.has(id.split('.')[0]!);

/** Темы, которые помощник может прочитать: разделы и подразделы по порядку. */
export function craftTopics(): CraftTopic[] {
  const order = (id: string) => id.split('.').map(Number);
  return SECTIONS.filter((s) => isTopic(s.id))
    .map(({ id, title }) => ({ id, title }))
    .sort((a, b) => {
      const [a1 = 0, a2 = 0] = order(a.id);
      const [b1 = 0, b2 = 0] = order(b.id);
      return a1 - b1 || a2 - b2;
    });
}

/** Полный текст темы («2» или «2.8»); undefined — нет такой темы. */
export function craftSection(id: string): string | undefined {
  const key = id.trim().replace(/\.$/, '');
  if (!isTopic(key)) return undefined;
  return SECTIONS.find((s) => s.id === key)?.body;
}

/** Короткая памятка — пункты раздела 7 без заголовка. */
export function craftMemo(): string {
  const s = SECTIONS.find((x) => x.id === MEMO_SECTION);
  return s ? s.body.replace(/^## .+\n+/, '') : '';
}

/** Часть системной инструкции: как пользоваться руководством, памятка и список тем. */
export function craftPrompt(): string {
  const topics = craftTopics();
  const toc = topics
    .filter((t) => !t.id.includes('.'))
    .map((main) => {
      const subs = topics.filter((t) => t.id.startsWith(`${main.id}.`)).map((t) => `${t.id} ${t.title}`);
      return `- ${main.id} ${main.title}${subs.length ? `: ${subs.join('; ')}` : ''}`;
    })
    .join('\n');
  return [
    'Ремесло. Когда помогаешь с сюжетом, сценами, персонажами, лором или стилем, опирайся на руководство по ремеслу писателя: ' +
      'памятка ниже, полный текст темы — инструментом get_craft_guide (например, topic «3.1» перед разбором сцены, «4.1» перед аркой персонажа). ' +
      'Схемы — инструменты, а не законы: предлагай их, но не навязывай и уважай замысел автора. ' +
      'Ссылаясь на приём, называй его коротко (например, «да, но / нет, и» или «ружьё Чехова»), чтобы автор мог найти его в руководстве.',
    `Памятка:\n${craftMemo()}`,
    `Темы руководства:\n${toc}`,
  ].join('\n\n');
}

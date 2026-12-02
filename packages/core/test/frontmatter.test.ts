import { describe, expect, it } from 'vitest';
import { FrontmatterError, parseMd, serializeMd } from '../src/io/frontmatter.js';
import { sceneFromMd, sceneToMeta } from '../src/model/codec.js';

const SCENE = `---
id: s1
title: Свет погас
status: draft          # idea | outline | draft | revised | final
characters: [ch_vera, ch_ildar]
storyDate: 1998-10-03
custom_field: что-то своё
nested:
  a: 1
  b: [x, y]
---
Текст сцены.

Второй абзац.
`;

describe('frontmatter', () => {
  it('разбирает метаданные и тело', () => {
    const md = parseMd(SCENE);
    expect(md.meta.title).toBe('Свет погас');
    expect(md.meta.storyDate).toBe('1998-10-03'); // дата остаётся строкой
    expect(md.body).toBe('Текст сцены.\n\nВторой абзац.\n');
  });

  it('без изменений возвращает файл байт в байт', () => {
    const md = parseMd(SCENE);
    expect(serializeMd(md.meta, md.body, md)).toBe(SCENE);
  });

  it('при правке одного поля сохраняет комментарии, порядок, стиль списков и неизвестные поля', () => {
    const md = parseMd(SCENE);
    const out = serializeMd({ ...md.meta, title: 'Новое название', status: 'revised' }, md.body, md);
    expect(out).toContain('title: Новое название');
    expect(out).toContain('status: revised          # idea | outline | draft | revised | final');
    expect(out).toContain('characters: [ch_vera, ch_ildar]');
    expect(out).toContain('custom_field: что-то своё');
    expect(out).toContain('b: [x, y]');
    expect(parseMd(out).meta.nested).toEqual({ a: 1, b: ['x', 'y'] });
    expect(out.endsWith('---\nТекст сцены.\n\nВторой абзац.\n')).toBe(true);
  });

  it('правка значения меняет только его, не трогая остальные строки', () => {
    const md = parseMd(SCENE);
    const out = serializeMd({ ...md.meta, storyDate: '1998-10-04' }, md.body, md);
    expect(out).toBe(SCENE.replace('1998-10-03', '1998-10-04'));
  });

  it('удаление ключа с многострочным значением убирает его строки целиком', () => {
    const md = parseMd(SCENE);
    const { nested: _n, ...rest } = md.meta;
    const out = serializeMd(rest, md.body, md);
    expect(out).toBe(SCENE.replace('nested:\n  a: 1\n  b: [x, y]\n', ''));
  });

  it('строки с двоеточием и кавычками экранируются', () => {
    const md = parseMd(SCENE);
    const title = 'Глава: «Свет» — "ночь" # не комментарий';
    const out = serializeMd({ ...md.meta, title }, md.body, md);
    expect(parseMd(out).meta.title).toBe(title);
  });

  it('удаляет ключи со значением undefined и добавляет новые в конец', () => {
    const md = parseMd(SCENE);
    const out = serializeMd({ ...md.meta, custom_field: undefined, pov: 'ch_vera' }, md.body, md);
    const meta = parseMd(out).meta;
    expect(meta).not.toHaveProperty('custom_field');
    expect(Object.keys(meta).at(-1)).toBe('pov');
  });

  it('новые списки строк пишутся в одну строку', () => {
    const out = serializeMd({ id: 's2', characters: ['a', 'b'] }, 'Текст');
    expect(out).toBe('---\nid: s2\ncharacters: [a, b]\n---\nТекст');
  });

  it('сохраняет переводы строк CRLF', () => {
    const crlf = SCENE.replace(/\n/g, '\r\n');
    const md = parseMd(crlf);
    expect(md.body).toBe('Текст сцены.\r\n\r\nВторой абзац.\r\n');
    const out = serializeMd({ ...md.meta, title: 'X' }, md.body, md);
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('файл без frontmatter — всё тело', () => {
    const md = parseMd('Просто текст');
    expect(md.meta).toEqual({});
    expect(md.body).toBe('Просто текст');
  });

  it('ошибки YAML и незакрытый frontmatter', () => {
    expect(() => parseMd('---\ntitle: [\n---\n')).toThrow(FrontmatterError);
    expect(() => parseMd('---\ntitle: x\nтекст')).toThrow(FrontmatterError);
    expect(() => parseMd('---\n- a\n- b\n---\n')).toThrow(FrontmatterError);
  });
});

describe('кодек сцены', () => {
  it('поля неверного типа уходят в extra и не теряются', () => {
    const md = parseMd('---\nid: s1\ntitle: T\nstatus: unknown_status\ncharacters: ch_vera\n---\n');
    const scene = sceneFromMd(md.meta, md.body, 's1');
    expect(scene.status).toBe('draft');
    expect(scene.characters).toEqual([]);
    expect(scene.extra).toEqual({ status: 'unknown_status', characters: 'ch_vera' });
    expect(serializeMd(sceneToMeta(scene, md.meta), scene.text, md)).toBe(md.raw);
  });

  it('значения по умолчанию не дописываются в файл', () => {
    const md = parseMd('---\nid: s1\ntitle: T\n---\n');
    const scene = sceneFromMd(md.meta, md.body, 's1');
    expect(serializeMd(sceneToMeta(scene, md.meta), scene.text, md)).toBe(md.raw);
  });
});

import { describe, expect, it } from 'vitest';
import { appendMcpLog, readMcpLog } from '../src/io/mcp-log.js';
import { Project } from '../src/io/project.js';
import {
  ProposalError,
  applyProposalEdits,
  createComment,
  createEditProposal,
  decide,
  listProposals,
  locateAnchor,
  pendingCounts,
  readProposal,
  resolveEdits,
  saveProposal,
} from '../src/io/proposals.js';
import { exampleCopy } from './helpers.js';

const TEXT = 'Маяк погас. Вера поднялась наверх. Вера увидела журнал. Ветер выл.';

describe('правки: разбор', () => {
  it('по find и по диапазону, с контекстом', () => {
    const [a, b] = resolveEdits(TEXT, [
      { find: 'поднялась наверх', replace: 'взбежала наверх' },
      { from: 0, to: 4, replace: 'Фонарь' },
    ]);
    expect(a).toMatchObject({
      id: 'e1',
      before: 'поднялась наверх',
      after: 'взбежала наверх',
      status: 'pending',
    });
    expect(a!.from).toBe(TEXT.indexOf('поднялась'));
    expect(a!.contextBefore.endsWith('Вера ')).toBe(true);
    expect(b).toMatchObject({ id: 'e2', from: 0, to: 4, before: 'Маяк' });
  });

  it('понятные ошибки', () => {
    expect(() => resolveEdits(TEXT, [{ find: 'нет такого', replace: 'x' }])).toThrow(/не найден/);
    expect(() => resolveEdits(TEXT, [{ find: 'Вера', replace: 'Она' }])).toThrow(/2 раз.*occurrence/);
    expect(resolveEdits(TEXT, [{ find: 'Вера', replace: 'Она', occurrence: 2 }])[0]!.from).toBe(
      TEXT.lastIndexOf('Вера'),
    );
    expect(() => resolveEdits(TEXT, [{ find: 'Вера', replace: 'Она', occurrence: 3 }])).toThrow(/№3/);
    expect(() => resolveEdits(TEXT, [{ from: 5, to: 500, replace: 'x' }])).toThrow(/вне текста/);
    expect(() =>
      resolveEdits(TEXT, [
        { find: 'Маяк погас', replace: 'a' },
        { from: 2, to: 6, replace: 'b' },
      ]),
    ).toThrow(/пересекаются/);
    expect(() => resolveEdits(TEXT, [{ find: 'Маяк', replace: 'Маяк' }])).toThrow(/ничего не меняет/);
    expect(() => resolveEdits(TEXT, [])).toThrow(ProposalError);
  });
});

describe('правки: применение', () => {
  it('применяет к неизменённому тексту', () => {
    const edits = resolveEdits(TEXT, [
      { find: 'поднялась наверх', replace: 'взбежала наверх' },
      { find: 'Ветер выл.', replace: '' },
      { from: TEXT.length, to: TEXT.length, replace: ' Конец.' },
    ]);
    const r = applyProposalEdits(TEXT, edits);
    expect(r.text).toBe('Маяк погас. Вера взбежала наверх. Вера увидела журнал.  Конец.');
    expect(r.applied).toEqual(['e1', 'e2', 'e3']);
    expect(r.stale).toEqual([]);
  });

  it('находит фрагмент, если автор изменил текст в другом месте', () => {
    const edits = resolveEdits(TEXT, [{ find: 'увидела журнал', replace: 'нашла журнал' }]);
    const changed = `Ночь. ${TEXT.replace('Маяк погас.', 'Маяк внезапно погас.')}`;
    const r = applyProposalEdits(changed, edits);
    expect(r.text).toBe(changed.replace('увидела журнал', 'нашла журнал'));
  });

  it('при повторах выбирает вхождение по контексту', () => {
    const t = 'Он сказал: да. Она сказала: нет. Он сказал: да. Конец.';
    const [e] = resolveEdits(t, [{ find: 'Он сказал: да', replace: 'Он кивнул', occurrence: 2 }]);
    const shifted = `Вступление. ${t}`;
    expect(applyProposalEdits(shifted, [e!]).text).toBe(
      'Вступление. Он сказал: да. Она сказала: нет. Он кивнул. Конец.',
    );
  });

  it('устаревшая правка не применяется', () => {
    const edits = resolveEdits(TEXT, [{ find: 'Ветер выл.', replace: 'Ветер стих.' }]);
    const r = applyProposalEdits(TEXT.replace('Ветер выл.', 'Тишина.'), edits);
    expect(r.applied).toEqual([]);
    expect(r.stale).toEqual(['e1']);
  });
});

describe('предложения и заметки на диске', () => {
  it('сохраняются, читаются, считаются и закрываются', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const text = p.getScene('s1')!.text;
    const edit = createEditProposal(
      's1',
      text,
      [{ find: 'Маяк погас', replace: 'Свет погас' }],
      'Точнее',
      'claude',
    );
    const note = createComment('s1', text, 'Кабель перерезан', 'Кто это сделал? Стоит намекнуть раньше.');
    await saveProposal(fs, edit);
    await saveProposal(fs, note);
    const all = await listProposals(fs);
    expect(all.map((x) => x.id).sort()).toEqual([edit.id, note.id].sort());
    expect(pendingCounts(all).get('s1')).toBe(2);
    expect(locateAnchor(text, note)).toEqual({
      from: text.indexOf('Кабель перерезан'),
      to: text.indexOf('Кабель перерезан') + 'Кабель перерезан'.length,
    });

    const done = decide(edit, ['e1'], []);
    expect(done.status).toBe('resolved');
    expect(done.edits[0]!.status).toBe('accepted');
    await saveProposal(fs, done);
    expect((await readProposal(fs, edit.id))!.status).toBe('resolved');
    expect(pendingCounts(await listProposals(fs)).get('s1')).toBe(1);
  });

  it('частичное решение оставляет предложение открытым', () => {
    const p = createEditProposal(
      's1',
      TEXT,
      [
        { find: 'Маяк', replace: 'Фонарь' },
        { find: 'Ветер', replace: 'Шторм' },
      ],
      undefined,
    );
    const half = decide(p, [], ['e1']);
    expect(half.status).toBe('pending');
    expect(decide(half, ['e2'], []).status).toBe('resolved');
  });

  it('повреждённый файл предложения пропускается', async () => {
    const { fs } = await exampleCopy();
    await fs.mkdir('.pero/proposals');
    await fs.writeText('.pero/proposals/p_broken.json', '{ не json');
    expect(await listProposals(fs)).toEqual([]);
  });
});

describe('перечитывание файлов, изменённых снаружи', () => {
  it('сцена, новая сцена, project.json, удаление', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    expect(await p.reloadPath('scenes/s1.md')).toBe('unchanged');

    const raw = await fs.readText('scenes/s1.md');
    await fs.writeText('scenes/s1.md', raw.replace('Маяк погас', 'Свет погас'));
    expect(await p.reloadPath('scenes/s1.md')).toBe('changed');
    expect(p.getScene('s1')!.text).toContain('Свет погас');

    // Своя запись не считается внешним изменением.
    await p.saveScene({ ...p.getScene('s1')!, text: 'Своё.' });
    expect(await p.reloadPath('scenes/s1.md')).toBe('unchanged');

    // Новая сцена и её место в структуре.
    const other = await Project.open(fs);
    const created = await other.createScene('c1', { title: 'Снаружи', text: 'Текст' });
    expect(await p.reloadPath(`scenes/${created.id}.md`)).toBe('changed');
    expect(p.unplacedScenes()).toContain(created.id);
    expect(await p.reloadPath('project.json')).toBe('changed');
    expect(p.unplacedScenes()).toEqual([]);
    expect(p.sceneOrder()).toContain(created.id);
    expect(p.issues).toEqual([]);

    await fs.remove(`scenes/${created.id}.md`);
    expect(await p.reloadPath(`scenes/${created.id}.md`)).toBe('removed');
    expect(p.issues.map((i) => i.kind)).toEqual(['missing_scene_file']);

    expect(await p.reloadPath('.pero/history/x.md')).toBe('ignored');
    expect(await p.reloadPath('../evil.md')).toBe('ignored');
  });

  it('недописанный project.json не ломает структуру', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    await fs.writeText('project.json', '{ "version": 1, "tit');
    expect(await p.reloadPath('project.json')).toBe('ignored');
    expect(p.meta.title).toBe('Маяк на Северном мысу');
  });
});

describe('журнал MCP', () => {
  it('дописывает строки и укорачивает длинный текст', async () => {
    const { fs } = await exampleCopy();
    await appendMcpLog(fs, {
      tool: 'propose_edit',
      args: { sceneId: 's1', text: 'я'.repeat(2000) },
      ok: true,
    });
    await appendMcpLog(fs, { tool: 'create_scene', args: {}, ok: false, error: 'нет главы' });
    const log = await readMcpLog(fs);
    expect(log.map((l) => l.tool)).toEqual(['propose_edit', 'create_scene']);
    expect(String((log[0]!.args as { text: string }).text).length).toBeLessThan(600);
    expect(log[1]).toMatchObject({ ok: false, error: 'нет главы' });
  });
});

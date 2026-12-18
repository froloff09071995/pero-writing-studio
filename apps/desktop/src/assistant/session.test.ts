import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Project, listProposals } from '@pero/core';
import { NodeFsAdapter } from '@pero/core/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppStore } from '../store/store';
import type { ChatBackend, TurnHooks } from './chat';
import { createAssistant, currentFocus, imageErrorText, imageShape } from './session';
import { AssistantError, DEFAULT_SETTINGS, asNetworkError, isLocalUrl, jsonOrThrow } from './settings';

const EXAMPLE = fileURLToPath(new URL('../../../../examples/lighthouse', import.meta.url));
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fsp.rm(d, { recursive: true, force: true })));
});

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x48, 0x44, 0x52,
]);

/** Модель-заглушка: на каждое сообщение вызывает заданные инструменты и отвечает текстом. */
class FakeChat implements ChatBackend {
  readonly seen: string[] = [];
  constructor(private readonly script: (hooks: TurnHooks, text: string) => void) {}
  async send(text: string, hooks: TurnHooks) {
    this.seen.push(text);
    expect(hooks.system()).toContain('propose_character');
    this.script(hooks, text);
  }
}

async function setup(script: (hooks: TurnHooks, text: string) => void) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pero-assistant-'));
  dirs.push(dir);
  await fsp.cp(EXAMPLE, dir, { recursive: true });
  const app = createAppStore({ fsFor: (root) => new NodeFsAdapter(root), autosaveMs: 20 });
  await app.getState().openProject(dir);
  const fake = new FakeChat(script);
  const prompts: string[] = [];
  const a = createAssistant({
    app,
    settings: () => ({ ...DEFAULT_SETTINGS, claudeKey: 'k', image: 'a1111' }),
    backend: () => fake,
    generate: async (_s, prompt) => {
      prompts.push(prompt);
      return PNG;
    },
  });
  return { dir, app, a, fake, prompts, items: () => a.store.getState().items };
}

describe('помощник в приложении', () => {
  it('в карточке персонажа: предлагает внешность и портрет, автор применяет', async () => {
    const { dir, app, a, fake, prompts, items } = await setup((h) => {
      const r1 = h.runTool('propose_character', {
        id: 'ch_vera',
        fields: { appearance: 'Серые глаза, шрам на брови' },
      });
      h.onChange(r1.change!);
      const r2 = h.runTool('propose_image', {
        characterId: 'ch_vera',
        kind: 'portrait',
        prompt: 'portrait of a woman',
      });
      h.onChange(r2.change!);
      h.onText('Предложил внешность и портрет.');
    });
    app.getState().setUi({ view: 'characters', characterId: 'ch_vera' });
    expect(currentFocus(app.getState())).toEqual({ kind: 'character', id: 'ch_vera' });

    await a.send('предложи внешность и создай фото');
    expect(fake.seen[0]).toContain('<context>');
    expect(fake.seen[0]).toContain('свитер брата');
    const [user, reply] = items();
    expect(user!.text).toBe('предложи внешность и создай фото');
    expect(reply!.text).toBe('Предложил внешность и портрет.');
    expect(reply!.cards.map((c) => c.change.kind)).toEqual(['character', 'image']);

    // Пока автор не нажал «Применить», файлы не меняются.
    const before = await fsp.readFile(path.join(dir, 'characters/ch_vera.md'), 'utf8');
    expect(before).not.toContain('шрам');

    const [fields, image] = reply!.cards;
    await a.apply(fields!.id);
    expect(app.getState().project!.characters.get('ch_vera')!.appearance).toBe('Серые глаза, шрам на брови');

    await a.apply(image!.id); // без картинки — ничего
    expect(items()[1]!.cards[1]!.status).toBe('pending');
    a.setPrompt(image!.id, 'portrait of a woman, grey eyes');
    await a.generate(image!.id);
    expect(prompts).toEqual(['portrait of a woman, grey eyes']);
    await a.apply(image!.id);
    expect(items()[1]!.cards.map((c) => c.status)).toEqual(['applied', 'applied']);
    const vera = (await Project.open(new NodeFsAdapter(dir))).characters.get('ch_vera')!;
    expect(vera.portrait).toMatch(/^assets\/characters\//);

    // Повторное сообщение на том же экране контекст заново не прикладывает.
    await a.send('спасибо');
    expect(fake.seen[1]).toBe('спасибо');
  });

  it('отклонённое предложение ничего не меняет; правки сцены уходят в предложения', async () => {
    const { app, a, items } = await setup((h) => {
      const r = h.runTool('propose_character', { fields: { name: 'Новый герой' } });
      h.onChange(r.change!);
      const text = app.getState().project!.getScene('s1')!.text;
      const s = h.runTool('propose_scene_edits', {
        sceneId: 's1',
        edits: [{ find: text.slice(0, 15), replace: 'X' }],
      });
      h.onChange(s.change!);
    });
    const count = app.getState().project!.characters.size;
    await a.send('придумай героя');
    const [hero, edit] = items()[1]!.cards;
    a.reject(hero!.id);
    await a.apply(hero!.id);
    expect(app.getState().project!.characters.size).toBe(count);
    await a.apply(edit!.id);
    expect(app.getState().proposals.some((p) => p.author === 'assistant')).toBe(true);
    expect((await listProposals(app.getState().project!.fs)).length).toBeGreaterThan(0);
  });

  it('поля и портрет, применённые одновременно, оба сохраняются', async () => {
    const { dir, app, a, items } = await setup((h) => {
      h.onChange(h.runTool('propose_character', { id: 'ch_vera', fields: { fear: 'Темноты' } }).change!);
      h.onChange(
        h.runTool('propose_image', { characterId: 'ch_vera', kind: 'portrait', prompt: 'p' }).change!,
      );
    });
    app.getState().setUi({ view: 'characters', characterId: 'ch_vera' });
    await a.send('сделай');
    const [fields, image] = items()[1]!.cards;
    await a.generate(image!.id);
    await Promise.all([a.apply(fields!.id), a.apply(image!.id), a.apply(fields!.id)]);
    const vera = (await Project.open(new NodeFsAdapter(dir))).characters.get('ch_vera')!;
    expect(vera.fear).toBe('Темноты');
    expect(vera.portrait).toBeTruthy();
  });

  it('цель, конфликт и исход: помощник предлагает, «Применить» обновляет открытую сцену, текст не теряется', async () => {
    const { dir, app, a, items } = await setup((h) => {
      h.onChange(
        h.runTool('propose_scene_meta', {
          sceneId: 's1',
          fields: {
            goal: 'Зажечь фонарь',
            conflict: 'Шторм',
            outcome: 'Фонарь гаснет',
            outcomeType: 'yesBut',
          },
        }).change!,
      );
    });
    await app.getState().selectScene('s1');
    await a.send('заполни цель, конфликт и исход');
    const [card] = items()[1]!.cards;
    expect(card!.change.kind).toBe('sceneMeta');

    app.getState().editText(`${app.getState().draft!.text}\nЕщё строка.`);
    await a.apply(card!.id);
    expect(items()[1]!.cards[0]!.status).toBe('applied');
    expect(items()[1]!.cards[0]!.fields!.map((f) => f.field)).toEqual([
      'goal',
      'conflict',
      'outcomeType',
      'outcome',
    ]);
    const d = app.getState().draft!;
    expect([d.goal, d.conflict, d.outcome, d.outcomeType]).toEqual([
      'Зажечь фонарь',
      'Шторм',
      'Фонарь гаснет',
      'yesBut',
    ]);
    expect(d.text).toContain('Ещё строка.');
    await app.getState().flush();
    const disk = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    expect(disk).toContain('outcomeType: yesBut');
    expect(disk).toContain('Ещё строка.');
  });

  it('изображение к сцене: помощник предлагает, автор создаёт и прикрепляет; правки текста не теряются', async () => {
    const { dir, app, a, items } = await setup((h) => {
      h.onChange(h.runTool('propose_scene_image', { sceneId: 's1', prompt: 'lamp room at night' }).change!);
    });
    await app.getState().selectScene('s1');
    expect(currentFocus(app.getState())).toEqual({ kind: 'scene', id: 's1' });
    await a.send('нарисуй фонарную');
    const [card] = items()[1]!.cards;
    expect(card!.change.kind).toBe('sceneImage');
    expect(imageShape(card!.change)).toBe('scene');
    expect(card!.prompt).toBe('lamp room at night');

    // Автор печатает, пока картинка создаётся.
    app.getState().editText(`${app.getState().draft!.text}
Новая строка.`);
    await a.generate(card!.id);
    await a.apply(card!.id);
    expect(items()[1]!.cards[0]!.status).toBe('applied');
    const [img] = app.getState().draft!.images!;
    expect(img).toMatch(/^assets\/scenes\/s1-/);
    expect(app.getState().draft!.text).toContain('Новая строка.');
    await app.getState().flush();
    const disk = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    expect(disk).toContain(img);
    expect(disk).toContain('Новая строка.');

    // Из файла и удаление — через store.
    const second = await app.getState().addSceneImage('s1', PNG);
    expect(app.getState().draft!.images).toEqual([img, second]);
    await app.getState().removeSceneImage('s1', img!);
    expect(app.getState().draft!.images).toEqual([second]);
  });

  it('ошибка провайдера показывается в ответе, а «Новый разговор» очищает чат', async () => {
    const { a, items } = await setup(() => {
      throw new Error('нет ключа');
    });
    await a.send('привет');
    expect(items()[1]!.error).toBe('нет ключа');
    expect(a.store.getState().busy).toBe(false);
    a.reset();
    expect(items()).toEqual([]);
  });

  it('ComfyUI отвечает 403 — подсказываем, как разрешить запросы от окна приложения', async () => {
    const err = await jsonOrThrow(new Response('', { status: 403 }), 'ComfyUI').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AssistantError);
    expect((err as AssistantError).status).toBe(403);
    const comfy = { ...DEFAULT_SETTINGS, image: 'comfyui' as const };
    const text = imageErrorText(err, comfy);
    expect(text).toContain('ComfyUI: HTTP 403');
    expect(text).toContain('--enable-cors-header http://tauri.localhost');
    // Другие ошибки и другие генераторы — без подсказки.
    expect(imageErrorText(err, { ...comfy, image: 'a1111' })).toBe('ComfyUI: HTTP 403');
    expect(imageErrorText(new AssistantError('ComfyUI: HTTP 500', 500), comfy)).toBe('ComfyUI: HTTP 500');
  });

  it('недоступный сервер (ошибка плагина Tauri) — как сетевая ошибка fetch, отмена и прочее — как есть', () => {
    const down = asNetworkError('error sending request for url (http://localhost:1234/v1/chat/completions)');
    expect(down).toBeInstanceOf(TypeError);
    expect(asNetworkError(new Error('error sending request for url (x)'))).toBeInstanceOf(TypeError);
    const ctl = new AbortController();
    ctl.abort();
    const err = new Error('error sending request for url (x)');
    expect(asNetworkError(err, ctl.signal)).toBe(err);
    expect(asNetworkError('url not allowed on the configured scope')).toBe(
      'url not allowed on the configured scope',
    );
  });

  it('локальные серверы — только на этом компьютере', () => {
    expect(isLocalUrl('http://localhost:1234/v1')).toBe(true);
    expect(isLocalUrl('http://127.0.0.1:7860')).toBe(true);
    expect(isLocalUrl('http://192.168.1.5:7860')).toBe(false);
    expect(isLocalUrl('https://localhost:1234')).toBe(false);
    expect(isLocalUrl('мусор')).toBe(false);
  });

  it('том и глава: фокус, пересказ и новые сцены; кадры сцены с картинкой, правки текста не теряются', async () => {
    let step = 0;
    const { dir, app, a, items } = await setup((h) => {
      step++;
      if (step === 1) {
        h.onChange(
          h.runTool('propose_synopsis', { kind: 'chapter', id: 'c1', synopsis: 'Маяк гаснет.' }).change!,
        );
        h.onChange(
          h.runTool('propose_structure', {
            parentKind: 'chapter',
            parentId: 'c1',
            items: [{ title: 'Утро после', synopsis: 'Вера идёт к мысу.' }],
          }).change!,
        );
      } else if (step === 2) {
        h.onChange(
          h.runTool('propose_shots', {
            sceneId: 's1',
            shots: [{ title: 'Потолок', description: 'Вспышки' }, { title: 'Лестница' }],
          }).change!,
        );
      } else {
        const shot = app.getState().draft!.shots![1]!;
        h.onChange(
          h.runTool('propose_scene_image', { sceneId: 's1', shotId: shot.id, prompt: 'stairs' }).change!,
        );
      }
    });
    const chapter = app.getState().project!.meta.volumes[0]!.chapters[0]!.id;
    expect(chapter).toBe('c1');
    await app.getState().openNode('chapter', 'c1');
    expect(app.getState().sceneId).toBeUndefined();
    expect(currentFocus(app.getState())).toEqual({ kind: 'chapter', id: 'c1' });
    await a.send('перескажи и предложи сцены');
    const cards = items()[1]!.cards;
    expect(cards.map((c) => c.change.kind)).toEqual(['synopsis', 'structure']);
    const before = app.getState().project!.findChapter('c1')!.chapter.scenes.length;
    await a.apply(cards[0]!.id);
    await a.apply(cards[1]!.id);
    const ch = app.getState().project!.findChapter('c1')!.chapter;
    expect(ch.synopsis).toBe('Маяк гаснет.');
    expect(ch.scenes).toHaveLength(before + 1);
    expect(app.getState().project!.getScene(ch.scenes.at(-1)!)!.title).toBe('Утро после');

    // Сцена: выбор сцены закрывает карточку главы.
    await app.getState().openScene('s1');
    expect(app.getState().ui.node).toBeUndefined();
    app.getState().editText(`${app.getState().draft!.text}\nНовая строка.`);
    await a.send('разбей на кадры');
    await a.apply(items()[3]!.cards[0]!.id);
    expect(app.getState().draft!.shots!.map((s) => s.title)).toEqual(['Потолок', 'Лестница']);
    expect(app.getState().draft!.text).toContain('Новая строка.');

    await a.send('картинку ко второму кадру');
    const img = items()[5]!.cards[0]!;
    expect(img.change).toMatchObject({ kind: 'sceneImage', shotId: app.getState().draft!.shots![1]!.id });
    await a.generate(img.id);
    await a.apply(img.id);
    expect(app.getState().draft!.shots![1]!.image).toMatch(/^assets\/shots\/s1-/);
    expect(app.getState().draft!.images).toBeUndefined();

    // Правка кадра в черновике — автосохранение.
    const first = app.getState().draft!.shots![0]!.id;
    app.getState().editShot(first, { description: '', title: 'Свет' });
    await app.getState().flush();
    const disk = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    expect(disk).toContain('title: Свет');
    expect(disk).not.toContain('Вспышки');
    expect(disk).toContain('Новая строка.');
    expect(disk).toContain('assets/shots/s1-');
  });
});

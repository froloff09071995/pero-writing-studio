import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AssistantSettings } from './settings';
import { portOf, probeChat, probeClaude, probeImage, probeLocal } from './status';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Заглушка сервера: адрес → ответ (или ошибка сети). */
function fakeFetch(routes: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    if (!key) throw new TypeError('connection refused');
    return routes[key]!();
  }) as typeof fetch;
  return { f, calls };
}

const S = (patch: Partial<AssistantSettings>): AssistantSettings => ({ ...DEFAULT_SETTINGS, ...patch });

describe('статус помощника: Claude', () => {
  it('без ключа — не настроен, без запросов', async () => {
    const { f, calls } = fakeFetch({});
    expect(await probeClaude(S({ claudeKey: ' ' }), f)).toEqual({ health: 'off', key: 'claude.noKey' });
    expect(calls).toHaveLength(0);
  });

  it('ключ и модель верны — сведения о модели (без генерации)', async () => {
    const { f, calls } = fakeFetch({
      'https://api.anthropic.com/v1/models/claude-opus-5-5': () =>
        json({
          id: 'claude-opus-5-5',
          display_name: 'Claude Opus 5.5',
          type: 'model',
          created_at: '2026-01-01',
        }),
    });
    const p = await probeClaude(S({ claudeKey: 'k' }), f);
    expect(p).toMatchObject({ health: 'ok', key: 'claude.ok', params: { model: 'Claude Opus 5.5' } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.init?.method ?? 'GET').toBe('GET');
  });

  it('неверный ключ, нет модели, нет сети', async () => {
    const err = (status: number) => () => json({ type: 'error', error: { type: 'x', message: 'm' } }, status);
    const url = 'https://api.anthropic.com/v1/models/';
    expect((await probeClaude(S({ claudeKey: 'k' }), fakeFetch({ [url]: err(401) }).f)).key).toBe(
      'claude.badKey',
    );
    expect((await probeClaude(S({ claudeKey: 'k' }), fakeFetch({ [url]: err(404) }).f)).key).toBe(
      'claude.badModel',
    );
    const offline = await probeClaude(S({ claudeKey: 'k' }), fakeFetch({}).f);
    expect(offline).toMatchObject({ health: 'down', key: 'claude.noConnection' });
  });
});

describe('статус помощника: локальная модель', () => {
  const base = 'http://localhost:1234';
  const local = (patch: Partial<AssistantSettings> = {}) => S({ chat: 'local', ...patch });

  it('сервер не отвечает', async () => {
    const p = await probeChat(local(), fakeFetch({}).f);
    expect(p).toMatchObject({ health: 'down', key: 'local.down' });
  });

  it('LM Studio: видно, загружена ли модель', async () => {
    const lms = (state: string) =>
      fakeFetch({
        [`${base}/v1/models`]: () => json({ data: [{ id: 'google/gemma-4-12b' }, { id: 'nomic-embed' }] }),
        [`${base}/api/v0/models`]: () =>
          json({
            data: [
              { id: 'google/gemma-4-12b', type: 'vlm', state },
              { id: 'nomic-embed', type: 'embeddings', state: 'loaded' },
            ],
          }),
      }).f;
    expect(await probeLocal(local({ localModel: 'google/gemma-4-12b' }), lms('loaded'))).toMatchObject({
      health: 'ok',
      key: 'local.loaded',
      model: 'google/gemma-4-12b',
      loaded: true,
    });
    expect(await probeLocal(local(), lms('not-loaded'))).toMatchObject({
      health: 'warn',
      key: 'local.notLoaded',
      model: 'google/gemma-4-12b', // пустая модель в настройках — первая не embeddings
      loaded: false,
    });
    expect(await probeLocal(local({ localModel: 'qwen-7b' }), lms('loaded'))).toMatchObject({
      health: 'warn',
      key: 'local.missing',
    });
  });

  it('другой сервер (Ollama) — без состояния загрузки; пустой список — нет моделей', async () => {
    const ollama = fakeFetch({
      'http://localhost:11434/v1/models': () => json({ data: [{ id: 'llama3' }] }),
    }).f;
    expect(await probeLocal(local({ localUrl: 'http://localhost:11434/v1' }), ollama)).toEqual({
      health: 'ok',
      key: 'local.ok',
      params: { model: 'llama3' },
      model: 'llama3',
    });
    const empty = fakeFetch({ [`${base}/v1/models`]: () => json({ data: [] }) }).f;
    expect((await probeLocal(local(), empty)).key).toBe('local.noModels');
    expect((await probeLocal(local({ localUrl: 'http://example.com/v1' }), empty)).key).toBe('local.noUrl');
  });
});

describe('статус помощника: рисование', () => {
  const fv = (i: { installed: boolean; running: boolean }) => ({
    fetch: fakeFetch({}).f,
    freeVideoInfo: async () => i,
  });

  it('FreeVideo: запущен, остановлен, не установлен', async () => {
    const s = S({ image: 'freevideo' });
    expect((await probeImage(s, fv({ installed: true, running: true }))).key).toBe('image.fvRunning');
    expect((await probeImage(s, fv({ installed: true, running: false }))).key).toBe('image.fvStopped');
    expect((await probeImage(s, fv({ installed: false, running: false }))).key).toBe('image.fvMissing');
    expect((await probeImage(S({ image: 'none' }), fv({ installed: true, running: true }))).health).toBe(
      'off',
    );
  });

  it('ComfyUI: 403 — работает, но не пускает окно; Automatic1111 без --api', async () => {
    const comfy = (status: number) => ({
      fetch: fakeFetch({ 'http://127.0.0.1:7860/system_stats': () => json({}, status) }).f,
      freeVideoInfo: async () => ({ installed: false, running: false }),
    });
    expect((await probeImage(S({ image: 'comfyui' }), comfy(200))).key).toBe('image.comfyui');
    expect((await probeImage(S({ image: 'comfyui' }), comfy(403))).key).toBe('image.comfyCors');
    const a1111 = {
      fetch: fakeFetch({ 'http://127.0.0.1:7860/sdapi/v1/samplers': () => json({}, 404) }).f,
      freeVideoInfo: async () => ({ installed: false, running: false }),
    };
    expect((await probeImage(S({ image: 'a1111' }), a1111)).key).toBe('image.noApi');
    expect((await probeImage(S({ image: 'a1111' }), fv({ installed: false, running: false }))).key).toBe(
      'image.down',
    );
  });

  it('OpenAI: ключ проверяется запросом сведений о модели', async () => {
    const { f, calls } = fakeFetch({ 'https://api.openai.com/v1/models/gpt-image-1': () => json({}, 401) });
    const p = await probeImage(S({ image: 'openai', openaiKey: 'sk' }), {
      fetch: f,
      freeVideoInfo: async () => ({ installed: false, running: false }),
    });
    expect(p.key).toBe('image.badKey');
    expect(new Headers(calls[0]!.init?.headers).get('Authorization')).toBe('Bearer sk');
  });
});

it('порт из адреса сервера', () => {
  expect(portOf('http://localhost:1234/v1')).toBe(1234);
  expect(portOf('http://localhost/v1')).toBe(80);
  expect(portOf('не адрес')).toBeUndefined();
});

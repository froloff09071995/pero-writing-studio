import { describe, expect, it } from 'vitest';
import { FreeVideo, type FvTransport, castDescription, fvAspect, sortViews } from './freevideo';

type Call = { method: string; path: string; body?: unknown };

/** Заглушка FreeVideo: отвечает по таблице, записывает запросы. */
function fake(routes: Record<string, (c: Call, n: number) => { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const counts = new Map<string, number>();
  const tr: FvTransport = {
    async call(method, path, body) {
      calls.push({ method, path, body });
      const key = `${method} ${path.split('?')[0]}`;
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      const r = routes[key];
      if (!r) throw new Error(`нет маршрута ${key}`);
      return r({ method, path, body }, n);
    },
    async file(url) {
      calls.push({ method: 'FILE', path: url });
      return new Uint8Array([1, 2, 3]);
    },
    async info() {
      return { installed: true, running: true };
    },
  };
  return { fv: new FreeVideo(tr, 0), calls };
}

const ok = (body: unknown) => ({ status: 200, body });

describe('FreeVideo', () => {
  it('рисует картинку: задание image, ожидание, скачивание результата', async () => {
    const { fv, calls } = fake({
      'POST /jobs': () => ok({ job: { id: 'j000000000001', status: 'waiting' } }),
      'GET /jobs/j000000000001': (_, n) =>
        ok(
          n < 2
            ? { id: 'j000000000001', status: 'running', progress: { fraction: 0.5 } }
            : {
                id: 'j000000000001',
                status: 'succeeded',
                result: { url: '/freevideo/agent/v1/media/x/a.png/file' },
              },
        ),
    });
    const bytes = await fv.image('маяк ночью', 'scene');
    expect([...bytes]).toEqual([1, 2, 3]);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/jobs',
      body: { kind: 'image', aspect: '16:9' },
    });
    expect(calls.at(-1)).toEqual({ method: 'FILE', path: '/freevideo/agent/v1/media/x/a.png/file' });
  });

  it('понятная ошибка, если задание не удалось или FreeVideo не запущен', async () => {
    const { fv } = fake({
      'POST /jobs': () => ok({ job: { id: 'j000000000002' } }),
      'GET /jobs/j000000000002': () =>
        ok({ id: 'j000000000002', status: 'failed', error: { code: 'generation_failed', message: 'x' } }),
    });
    await expect(fv.image('a', 'portrait')).rejects.toThrow(/видеопамяти/);

    const down = new FreeVideo(
      {
        call: () => Promise.reject(new Error('freevideo:not_running')),
        file: () => Promise.reject(new Error('freevideo:not_running')),
        info: async () => ({ installed: true, running: false }),
      },
      0,
    );
    await expect(down.image('a', 'portrait')).rejects.toThrow(/не запущен/);
  });

  it('ошибка API (403 и т. п.) — с текстом FreeVideo', async () => {
    const { fv } = fake({
      'GET /cast': () => ({ status: 403, body: { error: { code: 'forbidden', message: 'Not allowed' } } }),
    });
    await expect(fv.characters()).rejects.toThrow('FreeVideo: Not allowed');
  });

  it('виды персонажа: ждёт и задания, которые FreeVideo добавил после лица', async () => {
    const card = { id: 'c000000000001', kind: 'character', name: 'Вера', revision: 2, images: [] };
    const front = { label: 'front', media: { file: 'f', url: '/u/f' } };
    const { fv, calls } = fake({
      'POST /cast/c000000000001/generate': () => ok({ job: 'j1', jobs: ['j1'], card }),
      'GET /jobs/j1': () => ok({ id: 'j1', status: 'succeeded' }),
      'GET /jobs/j2': () => ok({ id: 'j2', status: 'succeeded' }),
      'GET /jobs/j3': () => ok({ id: 'j3', status: 'succeeded' }),
      'GET /cast/c000000000001': (_, n) =>
        ok(
          n === 1
            ? { ...card, generating: { job: 'j1', jobs: ['j1', 'j2', 'j3'] } }
            : { ...card, generating: null, images: [front, front] },
        ),
    });
    const progress: number[] = [];
    const done = await fv.generateViews('c000000000001', { onProgress: (f) => progress.push(f) });
    expect(done.images).toHaveLength(2);
    expect(calls[0]).toMatchObject({ body: { face: true, replace: false } });
    expect(calls.filter((c) => c.path.startsWith('/jobs/')).map((c) => c.path.split('?')[0])).toEqual([
      '/jobs/j1',
      '/jobs/j2',
      '/jobs/j3',
    ]);
  });

  it('виды персонажа: ошибка FreeVideo без картинок — понятный текст', async () => {
    const card = { id: 'c2', kind: 'character', name: 'Вера', images: [] };
    const { fv } = fake({
      'POST /cast/c2/generate': () => ok({ job: 'j1', jobs: ['j1'], card }),
      'GET /jobs/j1': () => ok({ id: 'j1', status: 'succeeded' }),
      'GET /cast/c2': () => ok({ ...card, generating: null, generate_error: { code: 'generation_failed' } }),
    });
    await expect(fv.generateViews('c2')).rejects.toThrow(/видеопамяти/);
  });

  it('виды персонажа: один вид не удался — остальные всё равно возвращаются', async () => {
    const card = { id: 'c3', kind: 'character', name: 'Вера', images: [] };
    const front = { label: 'front', media: { file: 'f', url: '/u/f' } };
    const { fv } = fake({
      'POST /cast/c3/generate': () => ok({ job: 'j1', jobs: ['j1', 'j2'], card }),
      'GET /jobs/j1': () => ok({ id: 'j1', status: 'succeeded' }),
      'GET /jobs/j2': () =>
        ok({ id: 'j2', status: 'failed', error: { code: 'invalid_request', message: 'bad' } }),
      'GET /cast/c3': () =>
        ok({ ...card, images: [front], generating: null, generate_error: { code: 'invalid_request' } }),
    });
    const done = await fv.generateViews('c3');
    expect(done.images).toHaveLength(1);
    expect(done.generate_error?.code).toBe('invalid_request');
  });

  it('отмена останавливает задание и в FreeVideo', async () => {
    const ac = new AbortController();
    const { fv, calls } = fake({
      'GET /jobs/j000000000005': () => {
        ac.abort();
        return ok({ id: 'j000000000005', status: 'running' });
      },
      'POST /jobs/j000000000005/cancel': () => ok({}),
    });
    await expect(fv.waitJob('j000000000005', ac.signal)).rejects.toThrow('aborted');
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/jobs/j000000000005/cancel' });
  });

  it('создание и обновление карточки', async () => {
    const { fv, calls } = fake({
      'POST /cast': () => ok({ id: 'c1', images: [] }),
      'PATCH /cast/c1': () => ok({ id: 'c1', images: [] }),
    });
    await fv.createCharacter('Вера', 'Седая женщина');
    await fv.updateCharacter({ id: 'c1', kind: 'character', name: 'Вера', revision: 3, images: [] }, 'Новая');
    expect(calls[0]?.body).toEqual({ kind: 'character', name: 'Вера', description: 'Седая женщина' });
    expect(calls[1]?.body).toEqual({ description: 'Новая', revision: 3 });
  });

  it('вспомогательное: пропорции, описание, порядок видов', () => {
    expect(fvAspect('portrait')).toBe('3:4');
    expect(fvAspect('fullBody')).toBe('9:16');
    expect(castDescription({ name: 'Вера', appearance: '  Седая,\n\nв плаще ' })).toBe(
      'Вера. Седая, в плаще',
    );
    expect(castDescription({ name: 'Вера', age: 34, appearance: 'Седая' })).toBe('Вера, возраст 34. Седая');
    expect(castDescription({ name: ' Вера ' })).toBe('Вера');
    expect(castDescription({ name: 'Вера', appearance: 'х'.repeat(1200) })).toHaveLength(998);
    const m = { file: 'f', url: 'u' };
    expect(
      sortViews([
        { label: 'back', media: m },
        { label: 'face', media: m },
        { label: 'front', media: m },
      ]).map((v) => v.label),
    ).toEqual(['face', 'front', 'back']);
  });
});

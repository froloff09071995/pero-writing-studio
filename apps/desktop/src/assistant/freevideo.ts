import { invoke } from '@tauri-apps/api/core';
import { t } from '../i18n';
import type { ImageShape } from './images';
import { AssistantError } from './settings';

/**
 * FreeVideo — локальная программа для видео и картинок (ComfyUI + свой API). Через неё «Перо»
 * рисует картинки моделью H3 Image и делает виды персонажа (лицо, спереди, сбоку, сзади).
 * Запросы идут через Rust (`src-tauri/src/freevideo.rs`): он знает адрес и токен FreeVideo,
 * а окно приложения их не видит.
 */
export interface FvTransport {
  call(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: unknown }>;
  file(url: string): Promise<Uint8Array>;
  info(): Promise<{ installed: boolean; running: boolean }>;
}

export const tauriTransport: FvTransport = {
  call: (method, path, body) => invoke('freevideo_call', { method, path, body: body ?? null }),
  file: async (url) => new Uint8Array(await invoke<ArrayBuffer>('freevideo_file', { url })),
  info: () => invoke('freevideo_info'),
};

export interface FvMedia {
  file: string;
  url: string;
}

/** Картинка карточки: вид персонажа (`face`, `front`, `side`, `back`, `three_quarter`…). */
export interface FvCardImage {
  media: FvMedia;
  label: string;
  by?: string;
}

export interface FvCard {
  id: string;
  kind: string;
  name: string;
  description?: string | null;
  revision?: number;
  images: FvCardImage[];
  /** Пока FreeVideo рисует виды: задания (список растёт — виды добавляются после лица). */
  generating?: { job: string; jobs?: string[] } | null;
  generate_error?: FvErrorBody | null;
}

export interface FvCardSummary {
  id: string;
  name: string;
  description?: string | null;
  images: number;
  thumbnail?: FvMedia;
  generating?: boolean;
}

interface FvJob {
  id: string;
  status: string;
  result?: { url?: string; file?: string };
  error?: FvErrorBody;
  progress?: { fraction?: number; percent?: number };
}

interface FvErrorBody {
  code?: string;
  message?: string;
  stage?: string;
}

const FINISHED = ['succeeded', 'failed', 'cancelled', 'interrupted'];

/** Пропорции FreeVideo для того, что рисуем. */
export function fvAspect(shape: ImageShape): string {
  return shape === 'portrait' ? '3:4' : shape === 'fullBody' ? '9:16' : '16:9';
}

/** Порядок видов персонажа: лицо — для портрета, спереди — для полного роста. */
export const VIEW_ORDER = ['face', 'front', 'three_quarter', 'side', 'back', 'sheet', 'other'];

export function sortViews(images: FvCardImage[]): FvCardImage[] {
  const rank = (l: string) => {
    const i = VIEW_ORDER.indexOf(l);
    return i < 0 ? VIEW_ORDER.length : i;
  };
  return [...images].sort((a, b) => rank(a.label) - rank(b.label));
}

/**
 * Описание для карточки FreeVideo (до 1000 знаков): имя, возраст и внешность из анкеты.
 * Имя нужно и в описании: по одной внешности («Высокая, сутулится…») модель не всегда
 * понимает, мужчина это или женщина.
 */
export function castDescription(c: { name: string; age?: number; appearance?: string }): string {
  const who = [c.name.trim(), c.age !== undefined ? t('freevideo.age', { age: c.age }) : '']
    .filter(Boolean)
    .join(', ');
  const look = c.appearance?.trim();
  const text = (look ? `${who}. ${look}` : who).replace(/\s+/g, ' ');
  return text.length > 1000 ? `${text.slice(0, 997)}…` : text;
}

/** Понятное сообщение об ошибке FreeVideo. */
export function fvErrorText(code: string | undefined, message?: string): string {
  switch (code) {
    case 'freevideo:not_installed':
      return t('freevideo.err.notInstalled');
    case 'freevideo:no_token':
      return t('freevideo.err.noToken');
    case 'freevideo:not_running':
      return t('freevideo.err.notRunning');
    case 'needs_confirmation':
      return t('freevideo.err.confirm');
    case 'generation_failed':
      return t('freevideo.err.failed');
    default:
      return message ? `FreeVideo: ${message}` : 'FreeVideo: ошибка';
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const tm = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(tm);
      reject(new DOMException('aborted', 'AbortError'));
    });
  });

export class FreeVideo {
  constructor(
    private readonly tr: FvTransport = tauriTransport,
    private readonly pauseMs = 1000,
  ) {}

  info() {
    return this.tr.info();
  }

  private async req<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
    let res: { status: number; body: unknown };
    try {
      res = await this.tr.call(method, path, body);
    } catch (e) {
      const code = String(e instanceof Error ? e.message : e);
      throw new AssistantError(fvErrorText(code.startsWith('freevideo:') ? code : undefined, code));
    }
    if (res.status >= 200 && res.status < 300) return res.body as T;
    const err = (res.body as { error?: FvErrorBody } | null)?.error;
    throw new AssistantError(fvErrorText(err?.code, err?.message ?? `HTTP ${res.status}`), res.status);
  }

  /** Дождаться задания (сервер держит запрос до 25 с). Отмена — останавливает и задание в FreeVideo. */
  async waitJob(id: string, signal?: AbortSignal, onProgress?: (f: number) => void): Promise<FvJob> {
    for (let i = 0; i < 2000; i++) {
      if (signal?.aborted) {
        await this.req('POST', `/jobs/${id}/cancel`).catch(() => undefined);
        throw new DOMException('aborted', 'AbortError');
      }
      const job = await this.req<FvJob>('GET', `/jobs/${id}?wait=${i === 0 ? 2 : 20}`);
      const f = job.progress?.fraction ?? (job.progress?.percent ?? NaN) / 100;
      if (onProgress && Number.isFinite(f)) onProgress(f);
      if (FINISHED.includes(job.status)) {
        if (job.status === 'succeeded') return job;
        throw new AssistantError(fvErrorText(job.error?.code, job.error?.message ?? job.status));
      }
      if (this.pauseMs) await sleep(this.pauseMs, signal).catch(() => undefined);
    }
    throw new AssistantError(fvErrorText(undefined, 'timeout'));
  }

  /** Картинка по описанию (модель картинок FreeVideo). */
  async image(prompt: string, shape: ImageShape, signal?: AbortSignal): Promise<Uint8Array> {
    const sub = await this.req<{ job?: { id: string } }>('POST', '/jobs', {
      kind: 'image',
      prompt: prompt.slice(0, 2000),
      aspect: fvAspect(shape),
      label: 'Перо',
    });
    if (!sub.job?.id) throw new AssistantError(fvErrorText(undefined, 'no job'));
    const job = await this.waitJob(sub.job.id, signal);
    if (!job.result?.url) throw new AssistantError(fvErrorText(undefined, 'no image'));
    return this.picture(job.result.url);
  }

  picture(url: string): Promise<Uint8Array> {
    return this.tr.file(url).catch((e: unknown) => {
      const code = String(e instanceof Error ? e.message : e);
      throw new AssistantError(fvErrorText(code.startsWith('freevideo:') ? code : undefined, code));
    });
  }

  async characters(): Promise<FvCardSummary[]> {
    const r = await this.req<{ cards?: FvCardSummary[] }>('GET', '/cast?kind=character');
    return r.cards ?? [];
  }

  card(id: string): Promise<FvCard> {
    return this.req<FvCard>('GET', `/cast/${id}`);
  }

  createCharacter(name: string, description: string): Promise<FvCard> {
    return this.req<FvCard>('POST', '/cast', {
      kind: 'character',
      name: name.slice(0, 120),
      description: description || null,
    });
  }

  /** Обновить описание карточки (с её версией, чтобы не затереть чужие правки). */
  updateCharacter(card: FvCard, description: string): Promise<FvCard> {
    return this.req<FvCard>('PATCH', `/cast/${card.id}`, {
      description: description || null,
      revision: card.revision,
    });
  }

  /**
   * Сделать виды персонажа по описанию; `replace` — заменить прежние сгенерированные.
   * FreeVideo сначала рисует лицо (или вид спереди), а задания на остальные виды добавляет
   * в карточку потом (`generating.jobs`), поэтому ждём, пока карточка не перестанет генерироваться.
   */
  async generateViews(
    id: string,
    opts: { replace?: boolean; signal?: AbortSignal; onProgress?: (f: number) => void } = {},
  ): Promise<FvCard> {
    const r = await this.req<{ job: string; jobs?: string[] }>('POST', `/cast/${id}/generate`, {
      face: true,
      replace: opts.replace ?? false,
    });
    const done = new Set<string>();
    // Один неудавшийся вид (например, «сзади») не отменяет остальные: ошибка — только если не вышло ничего.
    let failed: unknown;
    let jobs = r.jobs?.length ? r.jobs : [r.job];
    for (let round = 0; round < 50; round++) {
      for (const j of jobs) {
        if (done.has(j)) continue;
        const total = jobs.length;
        await this.waitJob(j, opts.signal, (f) => opts.onProgress?.((done.size + f) / total)).catch(
          async (e: unknown) => {
            if ((e as Error).name !== 'AbortError') {
              failed = e;
              return;
            }
            // Отмена — остановить и остальные задания этой карточки.
            for (const other of jobs) {
              if (!done.has(other) && other !== j) {
                await this.req('POST', `/jobs/${other}/cancel`).catch(() => undefined);
              }
            }
            throw e;
          },
        );
        done.add(j);
      }
      const card = await this.card(id);
      if (!card.generating) {
        if (!card.images.length) {
          if (card.generate_error) {
            throw new AssistantError(fvErrorText(card.generate_error.code, card.generate_error.message));
          }
          if (failed) throw failed;
        }
        return card;
      }
      const next = card.generating.jobs ?? [card.generating.job];
      if (next.every((j) => done.has(j))) {
        // Задания закончились, карточка ещё не обновилась — подождать немного.
        if (this.pauseMs) await sleep(this.pauseMs * 2, opts.signal);
      }
      jobs = next;
    }
    return this.card(id);
  }
}

export const freeVideo = new FreeVideo();

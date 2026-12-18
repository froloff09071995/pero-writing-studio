import Anthropic, {
  APIConnectionError,
  AuthenticationError,
  NotFoundError,
  PermissionDeniedError,
} from '@anthropic-ai/sdk';
import { invoke } from '@tauri-apps/api/core';
import { freeVideo } from './freevideo';
import { type AssistantSettings, httpFetch, isLocalUrl, trimUrl } from './settings';

/**
 * Статус помощника: есть ли связь с моделью чата и с тем, чем рисовать, — и команды LM Studio.
 * Проверки ничего не генерируют и не тратят токены: Claude — сведения о модели по ключу,
 * локальный сервер — список моделей, генераторы картинок — короткий служебный запрос.
 */

export type Health = 'ok' | 'warn' | 'down' | 'off';

/** Ключ строки статуса (`assistant.status.<key>`) с подстановками. */
export interface Probe {
  health: Health;
  key: string;
  params?: Record<string, string>;
  /** Для локального сервера: модель, которую будет использовать помощник, и загружена ли она. */
  model?: string;
  loaded?: boolean;
}

type Fetch = typeof fetch;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

async function get(fetchImpl: Fetch, url: string, init?: RequestInit): Promise<Response | undefined> {
  try {
    return await fetchImpl(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(8000) });
  } catch {
    return undefined; // сервер не отвечает
  }
}

// ---------- Чат ----------

/** Claude: ключ и модель проверяются запросом сведений о модели (бесплатно, без токенов). */
export async function probeClaude(s: AssistantSettings, fetchImpl: Fetch = httpFetch): Promise<Probe> {
  if (!s.claudeKey.trim()) return { health: 'off', key: 'claude.noKey' };
  const client = new Anthropic({
    apiKey: s.claudeKey.trim(),
    dangerouslyAllowBrowser: true,
    fetch: fetchImpl,
    maxRetries: 0,
    timeout: 10_000,
  });
  try {
    const m = await client.models.retrieve(s.claudeModel);
    return { health: 'ok', key: 'claude.ok', params: { model: m.display_name || m.id } };
  } catch (e) {
    if (e instanceof AuthenticationError || e instanceof PermissionDeniedError) {
      return { health: 'down', key: 'claude.badKey' };
    }
    if (e instanceof NotFoundError) {
      return { health: 'down', key: 'claude.badModel', params: { model: s.claudeModel } };
    }
    if (e instanceof APIConnectionError) return { health: 'down', key: 'claude.noConnection' };
    return { health: 'down', key: 'error', params: { message: errText(e) } };
  }
}

interface LmsModel {
  id?: string;
  type?: string;
  state?: string;
}

/**
 * Локальный сервер: отвечает ли он и какая модель. У LM Studio есть ещё `/api/v0/models` с
 * состоянием каждой модели (loaded / not-loaded) — по нему видно, загружена ли нужная.
 */
export async function probeLocal(s: AssistantSettings, fetchImpl: Fetch = httpFetch): Promise<Probe> {
  if (!isLocalUrl(s.localUrl)) return { health: 'off', key: 'local.noUrl' };
  const base = trimUrl(s.localUrl);
  const res = await get(fetchImpl, `${base}/models`);
  if (!res) return { health: 'down', key: 'local.down', params: { url: base } };
  if (!res.ok) return { health: 'down', key: 'error', params: { message: `HTTP ${res.status}` } };
  let ids: string[] = [];
  try {
    const data = (await res.json()) as { data?: { id?: unknown }[] };
    ids = (data.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string');
  } catch {
    // не JSON — сервер ответил, но не тот
  }

  // Состояние моделей LM Studio (у других серверов этого адреса нет — тогда без него).
  let lms: LmsModel[] | undefined;
  const v0 = await get(fetchImpl, `${base.replace(/\/v1$/, '')}/api/v0/models`);
  if (v0?.ok) {
    try {
      lms = ((await v0.json()) as { data?: LmsModel[] }).data;
    } catch {
      lms = undefined;
    }
  }
  const chatIds = lms
    ? lms.filter((m) => m.type !== 'embeddings').map((m) => m.id ?? '')
    : ids.filter((id) => !/embed/i.test(id));
  const model =
    s.localModel.trim() ||
    lms?.find((m) => m.state === 'loaded' && m.type !== 'embeddings')?.id ||
    chatIds[0];
  if (!model) return { health: 'warn', key: 'local.noModels' };
  if (s.localModel.trim() && chatIds.length && !chatIds.includes(model)) {
    return { health: 'warn', key: 'local.missing', params: { model }, model, loaded: false };
  }
  if (lms) {
    const loaded = lms.some((m) => m.id === model && m.state === 'loaded');
    return loaded
      ? { health: 'ok', key: 'local.loaded', params: { model }, model, loaded }
      : { health: 'warn', key: 'local.notLoaded', params: { model }, model, loaded };
  }
  return { health: 'ok', key: 'local.ok', params: { model }, model };
}

export function probeChat(s: AssistantSettings, fetchImpl: Fetch = httpFetch): Promise<Probe> {
  return s.chat === 'claude' ? probeClaude(s, fetchImpl) : probeLocal(s, fetchImpl);
}

// ---------- Рисование ----------

export interface ImageDeps {
  fetch: Fetch;
  freeVideoInfo(): Promise<{ installed: boolean; running: boolean }>;
}

const defaultImageDeps: ImageDeps = { fetch: httpFetch, freeVideoInfo: () => freeVideo.info() };

export async function probeImage(s: AssistantSettings, deps: ImageDeps = defaultImageDeps): Promise<Probe> {
  switch (s.image) {
    case 'none':
      return { health: 'off', key: 'image.none' };
    case 'freevideo': {
      try {
        const i = await deps.freeVideoInfo();
        if (!i.installed) return { health: 'down', key: 'image.fvMissing' };
        return i.running
          ? { health: 'ok', key: 'image.fvRunning' }
          : { health: 'down', key: 'image.fvStopped' };
      } catch (e) {
        return { health: 'down', key: 'error', params: { message: errText(e) } };
      }
    }
    case 'openai': {
      if (!s.openaiKey.trim()) return { health: 'off', key: 'image.noKey' };
      const res = await get(
        deps.fetch,
        `https://api.openai.com/v1/models/${encodeURIComponent(s.openaiModel)}`,
        {
          headers: { Authorization: `Bearer ${s.openaiKey.trim()}` },
        },
      );
      if (!res) return { health: 'down', key: 'image.noConnection' };
      if (res.status === 401 || res.status === 403) return { health: 'down', key: 'image.badKey' };
      if (!res.ok) return { health: 'down', key: 'error', params: { message: `HTTP ${res.status}` } };
      return { health: 'ok', key: 'image.openai', params: { model: s.openaiModel } };
    }
    case 'a1111':
    case 'comfyui': {
      if (!isLocalUrl(s.sdUrl)) return { health: 'off', key: 'image.noUrl' };
      const base = trimUrl(s.sdUrl);
      const res = await get(
        deps.fetch,
        s.image === 'a1111' ? `${base}/sdapi/v1/samplers` : `${base}/system_stats`,
      );
      if (!res) return { health: 'down', key: 'image.down', params: { url: base } };
      // Новый ComfyUI отвечает 403 окну приложения — сервер работает, но запросы не примет.
      if (s.image === 'comfyui' && res.status === 403) return { health: 'warn', key: 'image.comfyCors' };
      if (s.image === 'a1111' && res.status === 404) return { health: 'warn', key: 'image.noApi' };
      if (!res.ok) return { health: 'down', key: 'error', params: { message: `HTTP ${res.status}` } };
      return { health: 'ok', key: s.image === 'a1111' ? 'image.a1111' : 'image.comfyui' };
    }
  }
}

// ---------- LM Studio ----------

export type LmsAction = 'server_start' | 'load' | 'unload';

/** Есть ли на этом компьютере LM Studio с его программой командной строки (только настольное приложение). */
export async function lmStudioInstalled(): Promise<boolean> {
  if (!('__TAURI_INTERNALS__' in window)) return false;
  try {
    return (await invoke<{ installed: boolean }>('lmstudio_info')).installed;
  } catch {
    return false;
  }
}

/** Порт из адреса локального сервера (для `lms server start --port`). */
export function portOf(url: string): number | undefined {
  try {
    const u = new URL(url.trim());
    return Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  } catch {
    return undefined;
  }
}

export function runLmStudio(
  action: LmsAction,
  opts: { model?: string; port?: number } = {},
): Promise<string> {
  return invoke<string>('lmstudio_run', { action, model: opts.model ?? null, port: opts.port ?? null });
}

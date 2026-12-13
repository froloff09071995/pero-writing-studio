import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { getPref, setPref } from '../platform/native';

/**
 * Настройки помощника. Хранятся только на этом компьютере (localStorage окна приложения);
 * ключи уходят лишь к выбранному сервису, в заголовке запроса.
 */
export interface AssistantSettings {
  /** Чем отвечать в чате: Claude по ключу или локальная модель (LM Studio, Ollama). */
  chat: 'claude' | 'local';
  claudeKey: string;
  claudeModel: string;
  /** Адрес OpenAI-совместимого сервера: LM Studio — http://localhost:1234/v1, Ollama — http://localhost:11434/v1. */
  localUrl: string;
  /** Пусто — первая модель из списка сервера. */
  localModel: string;
  /** Чем рисовать: OpenAI по ключу, Automatic1111/Forge, ComfyUI, FreeVideo или ничем. */
  image: 'none' | 'openai' | 'a1111' | 'comfyui' | 'freevideo';
  openaiKey: string;
  openaiModel: string;
  /** Адрес Automatic1111/Forge (запуск с --api) или ComfyUI. */
  sdUrl: string;
  /** Модель ComfyUI (имя файла checkpoint); пусто — первая из установленных. */
  comfyCheckpoint: string;
}

export const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;

export const DEFAULT_SETTINGS: AssistantSettings = {
  chat: 'claude',
  claudeKey: '',
  claudeModel: 'claude-opus-5-5',
  localUrl: 'http://localhost:1234/v1',
  localModel: '',
  image: 'none',
  openaiKey: '',
  openaiModel: 'gpt-image-1',
  sdUrl: 'http://127.0.0.1:7860',
  comfyCheckpoint: '',
};

const KEY = 'assistant';

export function loadSettings(): AssistantSettings {
  try {
    const raw = JSON.parse(getPref(KEY) ?? '{}') as Partial<AssistantSettings>;
    const out = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof AssistantSettings)[]) {
      if (typeof raw[k] === typeof DEFAULT_SETTINGS[k]) (out as Record<string, unknown>)[k] = raw[k];
    }
    return out;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: AssistantSettings): void {
  setPref(KEY, JSON.stringify(s));
}

/** Готов ли чат: есть ключ Claude или адрес локального сервера. */
export function chatReady(s: AssistantSettings): boolean {
  return s.chat === 'claude' ? s.claudeKey.trim().length > 0 : isLocalUrl(s.localUrl);
}

export function imageReady(s: AssistantSettings): boolean {
  if (s.image === 'openai') return s.openaiKey.trim().length > 0;
  if (s.image === 'a1111' || s.image === 'comfyui') return isLocalUrl(s.sdUrl);
  return s.image === 'freevideo'; // адрес и токен FreeVideo «Перо» находит само
}

/**
 * Локальные серверы — только на этом компьютере: так же ограничен доступ к сети в
 * capabilities приложения (src-tauri/capabilities/default.json).
 */
export function isLocalUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  } catch {
    return false;
  }
}

export function trimUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Запросы помощника идут через Tauri (Rust): у локальных серверов нет заголовков CORS для окна
 * приложения. Вне Tauri (тесты, браузер при разработке) — обычный fetch.
 */
export const httpFetch: typeof fetch = async (input, init) => {
  if (!('__TAURI_INTERNALS__' in window)) return fetch(input, init);
  try {
    return await tauriFetch(input as string | URL | Request, init);
  } catch (e) {
    throw asNetworkError(e, init?.signal);
  }
};

/**
 * Плагин Tauri сообщает о недоступном сервере обычной ошибкой (строкой или Error) («error sending request for url…»),
 * а `fetch` — `TypeError`. Приводим к `TypeError`, чтобы помощник показал «нет связи с сервером».
 * Отмену (кнопка «Стоп») не трогаем.
 */
export function asNetworkError(e: unknown, signal?: AbortSignal | null): unknown {
  if (signal?.aborted || (e instanceof DOMException && e.name === 'AbortError') || e instanceof TypeError) {
    return e;
  }
  const message = e instanceof Error ? e.message : String(e);
  // Прочие ошибки (например, адрес вне разрешённых) показываем как есть.
  return /error sending request|connection refused|timed out|dns error/i.test(message)
    ? new TypeError(message)
    : e;
}

export class AssistantError extends Error {
  /** HTTP-статус ответа сервера, если ошибка пришла от него. */
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/** Ответ сервера с понятной ошибкой при не-2xx. */
export async function jsonOrThrow<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      // нет тела
    }
    throw new AssistantError(`${what}: HTTP ${res.status}${detail ? ` — ${detail}` : ''}`, res.status);
  }
  return (await res.json()) as T;
}

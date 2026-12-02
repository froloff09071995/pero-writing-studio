import { type MessageKey, ru } from './ru';

export type { MessageKey };

const dict: Record<MessageKey, string> = ru;

/** Строка интерфейса по ключу с подстановкой `{name}`. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const s = dict[key] ?? key;
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

const numberFormat = new Intl.NumberFormat('ru-RU');

export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateFormat.format(d);
}

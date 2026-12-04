import type { AssistantChange, ToolOutcome } from '@pero/core';

/** Короткие сообщения об ошибках, которые провайдер показывает автору (ключи i18n `assistant.err.*`). */
export type ErrorKey =
  'refusal' | 'tooLong' | 'badKey' | 'rateLimit' | 'noConnection' | 'noModel' | 'tooManySteps';

/** Что нужно провайдеру на один ход разговора. */
export interface TurnHooks {
  /** Системная инструкция (строится заново на каждый запрос: персонажи могли добавиться). */
  system(): string;
  runTool(name: string, input: unknown): ToolOutcome;
  onText(delta: string): void;
  onChange(change: AssistantChange): void;
  say(key: ErrorKey): string;
  signal: AbortSignal;
}

/** Провайдер чата: хранит свою историю в своём формате и проводит ход с вызовами инструментов. */
export interface ChatBackend {
  send(text: string, hooks: TurnHooks): Promise<void>;
}

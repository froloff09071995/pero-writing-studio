import { type RuleIssue, type SceneMetrics, checkText, resolveRuleSettings, sceneMetrics } from '@pero/core';

/** Проверка запускается через 500 мс после паузы ввода. */
export const CHECK_DELAY_MS = 500;

export interface CheckRequest {
  id: number;
  text: string;
  settings: unknown;
}

export interface CheckResponse {
  id: number;
  text: string;
  issues: RuleIssue[];
  metrics: SceneMetrics;
}

type Listener = (r: CheckResponse) => void;

/**
 * Клиент фоновой проверки: откладывает запрос, отправляет только последний текст
 * и отдаёт только ответ на последний запрос. Без Web Worker проверяет в основном потоке.
 */
export class RulesClient {
  private worker: Worker | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastId = 0;

  constructor(private readonly onResult: Listener) {
    try {
      this.worker = new Worker(new URL('./rules.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<CheckResponse>) => {
        if (e.data.id === this.lastId) this.onResult(e.data);
      };
    } catch {
      this.worker = undefined;
    }
  }

  request(text: string, settings: unknown, immediate = false): void {
    if (this.timer) clearTimeout(this.timer);
    const run = (): void => {
      const req: CheckRequest = { id: ++this.lastId, text, settings };
      if (this.worker) this.worker.postMessage(req);
      else
        this.onResult({
          id: req.id,
          text,
          issues: checkText(text, resolveRuleSettings(settings)),
          metrics: sceneMetrics(text),
        });
    };
    if (immediate) run();
    else this.timer = setTimeout(run, CHECK_DELAY_MS);
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.worker?.terminate();
  }
}

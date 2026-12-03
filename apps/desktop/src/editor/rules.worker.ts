/// <reference lib="webworker" />
import { type CheckRequest, type CheckResponse, runCheck } from './rules-client';

// Проверка правил в отдельном потоке, чтобы длинная сцена не тормозила ввод.
self.onmessage = (e: MessageEvent<CheckRequest>) => {
  const { id, text, settings } = e.data;
  const response: CheckResponse = { id, text, ...runCheck(text, settings) };
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(response);
};

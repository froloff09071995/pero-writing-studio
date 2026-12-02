/// <reference lib="webworker" />
import { checkText, resolveRuleSettings, sceneMetrics } from '@pero/core';
import type { CheckRequest, CheckResponse } from './rules-client';

// Проверка правил в отдельном потоке, чтобы длинная сцена не тормозила ввод.
self.onmessage = (e: MessageEvent<CheckRequest>) => {
  const { id, text, settings } = e.data;
  const response: CheckResponse = {
    id,
    text,
    issues: checkText(text, resolveRuleSettings(settings)),
    metrics: sceneMetrics(text),
  };
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(response);
};

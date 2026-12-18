import { appStore } from '../store/app-store';
import { assistant } from './instance';
import { chatReady, loadSettings } from './settings';

/** Открыть панель помощника и, если он настроен и свободен, сразу задать вопрос. */
export function askAssistant(text: string): void {
  appStore.getState().setUi({ assistant: true });
  if (chatReady(loadSettings()) && !assistant.store.getState().busy) void assistant.send(text);
}

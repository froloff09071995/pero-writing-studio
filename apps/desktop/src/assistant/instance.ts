import { currentSelection } from '../editor/bridge';
import { appStore } from '../store/app-store';
import { ClaudeChat } from './claude';
import { generateImage } from './images';
import { LocalChat } from './local';
import { createAssistant } from './session';
import { loadSettings } from './settings';

/** Помощник приложения: один разговор на открытый проект. */
export const assistant = createAssistant({
  app: appStore,
  settings: loadSettings,
  backend: (s) =>
    s.chat === 'claude'
      ? new ClaudeChat(s.claudeKey.trim(), s.claudeModel)
      : new LocalChat(s.localUrl, s.localModel),
  generate: generateImage,
  selection: currentSelection,
});

// Другой проект — новый разговор.
let lastProject = appStore.getState().project;
appStore.subscribe((s) => {
  if (s.project !== lastProject) {
    lastProject = s.project;
    assistant.reset();
  }
});

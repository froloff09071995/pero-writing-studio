import {
  type AssistantChange,
  type AssistantFocus,
  type FieldChange,
  assistantSystemPrompt,
  changeFields,
  focusContext,
  focusKey,
  runAssistantTool,
} from '@pero/core';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { getLang, t } from '../i18n';
import { MAP_PREFIX, type App } from '../store/store';
import type { ChatBackend, ErrorKey } from './chat';
import type { ImageShape } from './images';
import { type AssistantSettings, AssistantError } from './settings';

/**
 * Новые версии ComfyUI отвечают 403 на запросы с чужого адреса, а окно приложения
 * (`http://tauri.localhost` в Windows) для него чужое. Подсказываем, как разрешить.
 */
export function imageErrorText(e: unknown, s: AssistantSettings): string {
  const msg = String(e instanceof Error ? e.message : e);
  if (e instanceof AssistantError && e.status === 403 && s.image === 'comfyui') {
    const origin =
      typeof location !== 'undefined' && location.origin !== 'null'
        ? location.origin
        : 'http://tauri.localhost';
    return `${msg}
${t('assistant.image.comfyForbidden', { origin })}`;
  }
  return msg;
}

export type CardStatus = 'pending' | 'applied' | 'rejected';

/** Предложение помощника в чате: автор применяет или отклоняет его. */
export interface Card {
  id: string;
  change: AssistantChange;
  status: CardStatus;
  error?: string;
  /** Для картинки: промпт (автор может поправить), созданное изображение и ход генерации. */
  prompt?: string;
  image?: Uint8Array;
  generating?: boolean;
  /** Применяется прямо сейчас. */
  applying?: boolean;
  /** Было/стало на момент применения (для показа после). */
  fields?: FieldChange[];
}

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  cards: Card[];
  error?: string;
}

/** Предложение картинки (персонажа или сцены) и её пропорции; для остальных предложений — undefined. */
export function imageShape(change: AssistantChange): ImageShape | undefined {
  if (change.kind === 'image') return change.image;
  if (change.kind === 'sceneImage') return 'scene';
  return undefined;
}

export interface AssistantState {
  items: ChatItem[];
  busy: boolean;
}

export interface AssistantDeps {
  app: StoreApi<App>;
  settings(): AssistantSettings;
  backend(s: AssistantSettings): ChatBackend;
  generate(s: AssistantSettings, prompt: string, kind: ImageShape, signal: AbortSignal): Promise<Uint8Array>;
  selection?(): string;
}

/** На что смотрит автор: открытая карточка персонажа, запись мира, сцена или книга целиком. */
export function currentFocus(app: App, selection = ''): AssistantFocus {
  const { ui, sceneId, project } = app;
  if (ui.view === 'characters' && ui.characterId && project?.characters.has(ui.characterId)) {
    return { kind: 'character', id: ui.characterId };
  }
  if (
    ui.view === 'world' &&
    ui.worldId &&
    !ui.worldId.startsWith(MAP_PREFIX) &&
    project?.world.has(ui.worldId)
  ) {
    return { kind: 'world', id: ui.worldId };
  }
  if (ui.view === 'manuscript' && ui.node && !sceneId) {
    const { kind, id } = ui.node;
    const exists =
      kind === 'volume' ? project?.meta.volumes.some((v) => v.id === id) : !!project?.findChapter(id);
    if (exists) return { kind, id };
  }
  if (ui.view === 'manuscript' && sceneId && project?.getScene(sceneId)) {
    return selection ? { kind: 'scene', id: sceneId, selection } : { kind: 'scene', id: sceneId };
  }
  return { kind: 'project' };
}

let seq = 0;
const nextId = (p: string) => `${p}${++seq}`;

export function createAssistant(deps: AssistantDeps) {
  const store = createStore<AssistantState>()(() => ({ items: [], busy: false }));
  let backend: ChatBackend | undefined;
  let backendFor = '';
  let lastFocus = '';
  let abort: AbortController | undefined;
  const imageAborts = new Map<string, AbortController>();

  const patchItem = (id: string, fn: (i: ChatItem) => ChatItem) =>
    store.setState((s) => ({ items: s.items.map((i) => (i.id === id ? fn(i) : i)) }));
  const patchCard = (cardId: string, fn: (c: Card) => Card) =>
    store.setState((s) => ({
      items: s.items.map((i) =>
        i.cards.some((c) => c.id === cardId)
          ? { ...i, cards: i.cards.map((c) => (c.id === cardId ? fn(c) : c)) }
          : i,
      ),
    }));
  const findCard = (cardId: string) =>
    store
      .getState()
      .items.flatMap((i) => i.cards)
      .find((c) => c.id === cardId);

  function reset(): void {
    abort?.abort();
    for (const a of imageAborts.values()) a.abort();
    imageAborts.clear();
    backend = undefined;
    backendFor = '';
    lastFocus = '';
    store.setState({ items: [], busy: false });
  }

  async function send(text: string): Promise<void> {
    const app = deps.app.getState();
    const project = app.project;
    const msg = text.trim();
    if (!project || !msg || store.getState().busy) return;
    const settings = deps.settings();
    const key = JSON.stringify([
      settings.chat,
      settings.claudeKey,
      settings.claudeModel,
      settings.localUrl,
      settings.localModel,
    ]);
    if (!backend || key !== backendFor) {
      backend = deps.backend(settings);
      backendFor = key;
      lastFocus = '';
    }
    await app.flush(); // модель читает сохранённый текст сцены

    // Открытая карточка или сцена прикладывается к сообщению, когда автор сменил экран.
    const focus = currentFocus(deps.app.getState(), deps.selection?.() ?? '');
    const fk = focusKey(focus) + (focus.kind === 'scene' && focus.selection ? `#${focus.selection}` : '');
    let payload = msg;
    if (fk !== lastFocus) {
      const ctx = focusContext(project, focus);
      if (ctx) payload = `<context>\n${ctx}\n</context>\n\n${msg}`;
    }

    const user: ChatItem = { id: nextId('u'), role: 'user', text: msg, cards: [] };
    const reply: ChatItem = { id: nextId('a'), role: 'assistant', text: '', cards: [] };
    store.setState((s) => ({ items: [...s.items, user, reply], busy: true }));
    abort = new AbortController();
    try {
      await backend.send(payload, {
        system: () => assistantSystemPrompt(project, getLang()),
        runTool: (name, input) => runAssistantTool(project, name, input),
        onText: (delta) => patchItem(reply.id, (i) => ({ ...i, text: i.text + delta })),
        onChange: (change) =>
          patchItem(reply.id, (i) => ({
            ...i,
            cards: [
              ...i.cards,
              {
                id: nextId('c'),
                change,
                status: 'pending',
                ...(change.kind === 'image' || change.kind === 'sceneImage' ? { prompt: change.prompt } : {}),
              },
            ],
          })),
        say: (k: ErrorKey) => t(`assistant.err.${k}`),
        signal: abort.signal,
      });
      lastFocus = fk;
    } catch (e) {
      const aborted = abort.signal.aborted;
      patchItem(reply.id, (i) => ({
        ...i,
        error: aborted ? t('assistant.stopped') : e instanceof Error ? e.message : String(e),
      }));
    } finally {
      abort = undefined;
      patchItem(reply.id, (i) => ({ ...i, text: i.text.trim() }));
      store.setState({ busy: false });
    }
  }

  function stop(): void {
    abort?.abort();
  }

  // Применения идут строго по очереди: портрет и поля одного персонажа, применённые подряд,
  // иначе записали бы карточку каждый со своей старой копии.
  let applying: Promise<void> = Promise.resolve();

  function apply(cardId: string): Promise<void> {
    const card = findCard(cardId);
    if (!card || card.status !== 'pending' || card.applying) return applying;
    if (imageShape(card.change) && !card.image) return applying;
    patchCard(cardId, (c) => ({ ...c, applying: true }));
    applying = applying.then(async () => {
      const cur = findCard(cardId);
      if (!cur || cur.status !== 'pending') return;
      try {
        const project = deps.app.getState().project;
        const fields = project ? changeFields(project, cur.change) : [];
        patchCard(cardId, (c) => ({ ...c, fields }));
        await deps.app.getState().applyAssistantChange(cur.change, cur.image);
        patchCard(cardId, (c) => ({ ...c, status: 'applied', applying: false, error: undefined }));
      } catch (e) {
        patchCard(cardId, (c) => ({
          ...c,
          applying: false,
          error: e instanceof Error ? e.message : String(e),
        }));
      }
    });
    return applying;
  }

  function reject(cardId: string): void {
    imageAborts.get(cardId)?.abort();
    patchCard(cardId, (c) => ({ ...c, status: 'rejected', generating: false }));
  }

  function setPrompt(cardId: string, prompt: string): void {
    patchCard(cardId, (c) => ({ ...c, prompt }));
  }

  async function generate(cardId: string): Promise<void> {
    const card = findCard(cardId);
    if (!card || card.generating || card.status !== 'pending') return;
    const { change } = card;
    if (change.kind !== 'image' && change.kind !== 'sceneImage') return;
    const prompt = (card.prompt ?? change.prompt).trim();
    if (!prompt) return;
    const ctl = new AbortController();
    imageAborts.set(cardId, ctl);
    patchCard(cardId, (c) => ({ ...c, generating: true, error: undefined }));
    try {
      const shape = change.kind === 'image' ? change.image : 'scene';
      const image = await deps.generate(deps.settings(), prompt, shape, ctl.signal);
      if (!ctl.signal.aborted) patchCard(cardId, (c) => ({ ...c, image, generating: false }));
    } catch (e) {
      const msg =
        e instanceof AssistantError && e.message === 'none'
          ? t('assistant.image.notSet')
          : imageErrorText(e, deps.settings());
      patchCard(cardId, (c) => ({ ...c, generating: false, error: ctl.signal.aborted ? undefined : msg }));
    } finally {
      imageAborts.delete(cardId);
    }
  }

  return { store, send, stop, reset, apply, reject, setPrompt, generate };
}

export type Assistant = ReturnType<typeof createAssistant>;

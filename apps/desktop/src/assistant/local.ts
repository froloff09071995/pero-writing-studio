import { ASSISTANT_TOOLS } from '@pero/core';
import type { ChatBackend, TurnHooks } from './chat';
import { AssistantError, httpFetch, jsonOrThrow, trimUrl } from './settings';

/**
 * Локальная модель через OpenAI-совместимый сервер на этом компьютере (LM Studio, Ollama, llama.cpp,
 * Jan…). Формат `/chat/completions` с `tools` — общий для этих программ.
 */
interface LocalMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

interface Completion {
  choices?: { message?: LocalMessage; finish_reason?: string }[];
}

const TOOLS = ASSISTANT_TOOLS.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.input_schema },
}));

const MAX_STEPS = 8;

export class LocalChat implements ChatBackend {
  private readonly messages: LocalMessage[] = [];
  private model: string;
  private readonly base: string;

  constructor(url: string, model: string) {
    this.base = trimUrl(url);
    this.model = model.trim();
  }

  private async resolveModel(hooks: TurnHooks): Promise<string> {
    if (this.model) return this.model;
    const res = await httpFetch(`${this.base}/models`, { signal: hooks.signal });
    const list = await jsonOrThrow<{ data?: { id?: string }[] }>(res, 'models');
    const id = list.data?.find((m) => typeof m.id === 'string' && !/embed/i.test(m.id))?.id;
    if (!id) throw new AssistantError(hooks.say('noModel'));
    this.model = id;
    return id;
  }

  async send(text: string, hooks: TurnHooks): Promise<void> {
    const mark = this.messages.length;
    this.messages.push({ role: 'user', content: text });
    try {
      const model = await this.resolveModel(hooks);
      for (let step = 0; step < MAX_STEPS; step++) {
        const res = await httpFetch(`${this.base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{ role: 'system', content: hooks.system() }, ...this.messages],
            tools: TOOLS,
            stream: false,
          }),
          signal: hooks.signal,
        });
        const data = await jsonOrThrow<Completion>(res, model);
        const msg = data.choices?.[0]?.message;
        if (!msg) throw new AssistantError(`${model}: пустой ответ`);
        const calls = msg.tool_calls ?? [];
        this.messages.push({
          role: 'assistant',
          content: msg.content ?? '',
          ...(calls.length ? { tool_calls: calls } : {}),
        });
        if (msg.content) hooks.onText(msg.content);
        if (!calls.length) return;
        for (const call of calls) {
          let input: unknown;
          let out;
          try {
            input = call.function.arguments ? JSON.parse(call.function.arguments) : {};
            out = hooks.runTool(call.function.name, input);
          } catch {
            out = { content: 'Аргументы — не JSON; повтори вызов с корректным JSON', isError: true };
          }
          if (out.change) hooks.onChange(out.change);
          this.messages.push({ role: 'tool', tool_call_id: call.id, content: out.content });
        }
        if (msg.content) hooks.onText('\n\n');
      }
      throw new AssistantError(hooks.say('tooManySteps'));
    } catch (e) {
      this.messages.length = mark; // неудачный ход не остаётся в истории
      if (e instanceof TypeError) throw new AssistantError(hooks.say('noConnection'));
      throw e;
    }
  }
}

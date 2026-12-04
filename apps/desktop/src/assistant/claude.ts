import Anthropic from '@anthropic-ai/sdk';
import { ASSISTANT_TOOLS } from '@pero/core';
import type { ChatBackend, TurnHooks } from './chat';
import { AssistantError, httpFetch } from './settings';

const MAX_STEPS = 10;

/** Серверный запасной вариант при отказе модели есть у Opus, Sonnet и Fable (у Haiku его нет). */
function hasFallback(model: string): boolean {
  return /^claude-(opus|sonnet|fable)-/.test(model);
}

const TOOLS: Anthropic.Beta.BetaTool[] = ASSISTANT_TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  input_schema: t.input_schema,
  // Длинные аргументы (промпт картинки, тексты полей) приходят по мере генерации;
  // проверяет их ядро (runAssistantTool) — неполный ввод вернётся модели ошибкой.
  eager_input_streaming: true,
}));

/** Чат с Claude по ключу автора: официальный SDK, запросы — через Tauri. */
export class ClaudeChat implements ChatBackend {
  private readonly client: Anthropic;
  private readonly messages: Anthropic.Beta.BetaMessageParam[] = [];

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({
      apiKey,
      // Ключ — самого автора и хранится на его компьютере; в чужой браузер он не попадает.
      dangerouslyAllowBrowser: true,
      fetch: httpFetch,
    });
  }

  async send(text: string, hooks: TurnHooks): Promise<void> {
    this.messages.push({ role: 'user', content: text });
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const stream = this.client.beta.messages.stream(
          {
            model: this.model,
            max_tokens: 16000,
            system: [{ type: 'text', text: hooks.system(), cache_control: { type: 'ephemeral' } }],
            tools: TOOLS,
            messages: this.messages,
            thinking: { type: 'adaptive' },
            ...(hasFallback(this.model)
              ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
              : {}),
          },
          { signal: hooks.signal },
        );
        stream.on('text', (delta) => hooks.onText(delta));
        const msg = await stream.finalMessage();
        this.messages.push({ role: 'assistant', content: msg.content });

        if (msg.stop_reason === 'refusal') throw new AssistantError(hooks.say('refusal'));
        if (msg.stop_reason === 'max_tokens') throw new AssistantError(hooks.say('tooLong'));
        if (msg.stop_reason !== 'tool_use') return;

        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const block of msg.content) {
          if (block.type !== 'tool_use') continue;
          const out = hooks.runTool(block.name, block.input);
          if (out.change) hooks.onChange(out.change);
          results.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: out.content,
            ...(out.isError ? { is_error: true } : {}),
          });
        }
        this.messages.push({ role: 'user', content: results });
        hooks.onText('\n\n');
      }
    } catch (e) {
      // Ход не удался — убираем незавершённый хвост, чтобы следующий запрос был корректным.
      this.rollback();
      if (e instanceof Anthropic.AuthenticationError) throw new AssistantError(hooks.say('badKey'));
      if (e instanceof Anthropic.RateLimitError) throw new AssistantError(hooks.say('rateLimit'));
      if (e instanceof Anthropic.APIUserAbortError) throw e;
      if (e instanceof Anthropic.APIConnectionError) throw new AssistantError(hooks.say('noConnection'));
      if (e instanceof Anthropic.APIError) throw new AssistantError(`Claude: ${e.message}`);
      throw e;
    }
  }

  /** Откат до последнего завершённого хода: история кончается ответом без вызова инструментов. */
  private rollback(): void {
    while (this.messages.length) {
      const last = this.messages[this.messages.length - 1]!;
      const done =
        last.role === 'assistant' &&
        Array.isArray(last.content) &&
        !last.content.some((b) => b.type === 'tool_use');
      if (done) return;
      this.messages.pop();
    }
  }
}

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GetPromptResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { ProjectRegistry } from './host.js';

/**
 * Промпты (SPEC 6.3). Они не содержат текста рукописи: только задание и подсказку,
 * какими инструментами собрать контекст. Так промпт остаётся коротким, а данные — свежими.
 */
export function registerPrompts(server: McpServer, registry: ProjectRegistry): void {
  const projectArg: Record<string, z.ZodString> = registry.multi
    ? { project: z.string().describe('Имя проекта') }
    : {};
  const inProject = (a: { project?: string }): string =>
    registry.multi && a.project
      ? ` (проект «${a.project}», передавай project="${a.project}" во все инструменты)`
      : '';
  const user = (text: string): GetPromptResult => ({
    messages: [{ role: 'user', content: { type: 'text', text } }],
  });

  server.registerPrompt(
    'review_scene',
    {
      description: 'Разбор сцены по правилам письма и по структуре',
      argsSchema: { ...projectArg, sceneId: z.string().describe('ID сцены') },
    },
    (a: { sceneId: string; project?: string }) =>
      user(
        `Разбери сцену ${a.sceneId}${inProject(a)} как внимательный редактор.\n` +
          `1. Прочитай её через read_scene и посмотри её место в get_structure.\n` +
          `2. Если доступен инструмент check_rules, вызови его для сцены и выбери самые важные замечания; ` +
          `не перечисляй всё подряд.\n` +
          `3. Оцени структуру сцены: есть ли цель, конфликт и итог (поля goal/conflict/outcome), ` +
          `меняется ли что-то к концу, двигает ли сцена свои арки.\n` +
          `4. Проверь персонажей: соответствуют ли реплики манере речи из профилей (get_character).\n` +
          `Ответь списком из 3–7 конкретных предложений с цитатами. Текст не переписывай целиком. ` +
          `Если доступен propose_edit, точечные исправления оформи одним предложением правок — ` +
          `автор примет или отклонит каждую в приложении; вопросы к фрагментам — через add_comment.`,
      ),
  );

  server.registerPrompt(
    'continue_scene',
    {
      description: 'Продолжение сцены в голосе автора с учётом персонажей',
      argsSchema: {
        ...projectArg,
        sceneId: z.string().describe('ID сцены'),
        words: z.string().optional().describe('Примерный объём продолжения в словах'),
      },
    },
    (a: { sceneId: string; words?: string; project?: string }) =>
      user(
        `Продолжи сцену ${a.sceneId}${inProject(a)}${a.words ? ` примерно на ${a.words} слов` : ''}.\n` +
          `Сначала прочитай её (read_scene), профили присутствующих персонажей (get_character) ` +
          `и одну-две соседние сцены из get_structure, чтобы уловить голос автора: длину фраз, ритм, ` +
          `лексику, оформление диалогов. Держись цели и конфликта сцены из её метаданных. ` +
          `Пиши в том же времени и от того же лица. Предложи текст в ответе. Если автор захочет вставить его ` +
          `в сцену — используй propose_edit со вставкой в конец (from и to равны длине текста сцены).`,
      ),
  );

  server.registerPrompt(
    'translate_scene',
    {
      description: 'Перевод сцены на другой язык с сохранением голоса автора',
      argsSchema: {
        ...projectArg,
        sceneId: z.string().describe('ID сцены'),
        lang: z.string().describe('Код языка перевода, например en'),
      },
    },
    (a: { sceneId: string; lang: string; project?: string }) =>
      user(
        `Переведи сцену ${a.sceneId}${inProject(a)} на язык «${a.lang}».\n` +
          `1. Прочитай оригинал (read_scene) и уже готовый перевод, если он есть (get_translation).\n` +
          `2. Чтобы имена и термины звучали одинаково во всей книге, посмотри переводы соседних сцен ` +
          `(get_translation_status, get_translation) и профили персонажей (get_character).\n` +
          `3. Сохрани абзацы, курсив и жирный (Markdown), ритм и голос автора; диалоги оформи по правилам ` +
          `языка перевода. Не сокращай и не добавляй.\n` +
          `4. Запиши результат через set_translation (с переведённым названием сцены). ` +
          `Если инструмент недоступен — выведи перевод в ответе.`,
      ),
  );

  server.registerPrompt(
    'continuity_check',
    { description: 'Проверка связности истории: персонажи, арки, даты', argsSchema: { ...projectArg } },
    (a: { project?: string }) =>
      user(
        `Проверь связность рукописи${inProject(a)}.\n` +
          `Вызови get_continuity_report, get_character_usage и get_timeline. ` +
          `Сгруппируй находки: пропавшие персонажи, застрявшие арки, хронология и возраст, ` +
          `сцены без POV, упомянутые, но не отмеченные персонажи. Для каждой группы — 1–2 самых важных ` +
          `пункта и конкретное предложение, что сделать. Отличай намеренное (флешбэки) от ошибок.`,
      ),
  );

  server.registerPrompt(
    'character_voice_check',
    {
      description: 'Соответствие реплик персонажа его манере речи',
      argsSchema: {
        ...projectArg,
        characterId: z.string().describe('ID персонажа'),
        sceneId: z.string().optional().describe('ID сцены; без него — все сцены с персонажем'),
      },
    },
    (a: { characterId: string; sceneId?: string; project?: string }) =>
      user(
        `Проверь голос персонажа ${a.characterId}${inProject(a)}.\n` +
          `Возьми профиль из get_character (поле speech — манера речи, а также характер и изъян). ` +
          (a.sceneId
            ? `Прочитай сцену ${a.sceneId} через read_scene. `
            : `Прочитай сцены, где он отмечен (usage.scenes), через read_scene. `) +
          `Выпиши его реплики и оцени каждую: звучит ли как он. Для выбивающихся реплик предложи вариант ` +
          `в его манере. Не правь чужие реплики.`,
      ),
  );
}

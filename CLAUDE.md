# Перо — правила работы для Claude Code

Задание целиком — в [SPEC.md](SPEC.md). Работаем по этапам из раздела 10; следующий этап — только после зелёных тестов и выполненных критериев приёмки текущего.

## Команды

pnpm на этой машине запускается через corepack: `corepack pnpm <…>` (или один раз `corepack enable` с правами администратора, и дальше просто `pnpm`).

- `pnpm install` — зависимости
- `pnpm test` — все тесты (vitest, проекты core, mcp-server, desktop)
- `pnpm build` — сборка всех пакетов (core и mcp-server через tsc, desktop через vite)
- `pnpm lint`, `pnpm typecheck`, `pnpm format` / `pnpm format:check`
- `pnpm desktop` — запустить приложение Tauri в режиме разработки (нужны Rust и MSVC Build Tools)
- `pnpm sidecar` — собрать MCP-сервер в один файл (`bun build --compile`) для Tauri sidecar: `apps/desktop/src-tauri/binaries/pero-mcp-<target-triple>`
- `pnpm --filter @pero/desktop tauri build --bundles msi` (или `deb,appimage` на Linux) — установщик; в CI — задача `installers`
- Android: `pnpm --filter @pero/desktop tauri android build --debug --apk --target x86_64` (нужны ANDROID_HOME, NDK_HOME, JAVA_HOME = JDK 17); установить в эмулятор — `adb install -r <apk>`. В CI — задача `android`
- `pnpm big-project <пустая папка>` — большой проект (500 сцен, 310 тыс. слов) для проверки скорости приложения
- Выпуск: версия в `apps/desktop/src-tauri/tauri.conf.json`, тег `vX.Y.Z` → CI (`release`) создаёт выпуск на GitHub с установщиками
- `node packages/mcp-server/dist/index.js --project examples/lighthouse` — MCP-сервер после сборки
- `npx @modelcontextprotocol/inspector --cli node packages/mcp-server/dist/index.js --project examples/lighthouse --method tools/list` — проверка сервера через MCP Inspector (без `--cli` — веб-интерфейс)

## Устройство

- `packages/core` — вся доменная логика, без UI и без прямого доступа к `fs`: только через `FsAdapter`. Импорты внутри пакета с расширением `.js` (NodeNext).
  - Структура: том → глава → сцена → кадр. Пересказ тома и главы — `synopsis` в `project.json` (`Project.setSynopsis`); кадры — `Scene.shots` (`addShots`, `updateShot`, `moveShot`, `removeShot`, `setShotImage`, картинки в `assets/shots/`); в приложении — `views/NodeView.tsx` (`ui.node`, `openNode`) и `components/SceneShots.tsx` под редактором.
  - `model/` — типы и кодеки frontmatter ↔ сущности; `io/` — `Project` (открытие, запись, структура), снапшоты, атомарная запись, frontmatter без потерь.
  - `@pero/core/node` — `NodeFsAdapter` (только для Node: MCP и тесты).
  - Тесты core работают на копии `examples/lighthouse` во временной папке; сам пример тесты не меняют.
- `packages/mcp-server` — stdio-сервер на `@modelcontextprotocol/sdk`. stdout занят протоколом: логи только в stderr.
  - `host.ts` — проекты в памяти с перечитыванием при изменении файлов; `tools-read.ts`, `tools-write.ts` (каждый вызов пишется в `.pero/mcp-log.jsonl`, удаления нет), `resources.ts`, `prompts.ts`; `server.ts` собирает всё вместе (тесты подключаются через InMemoryTransport).
- Предложения Claude — `packages/core/src/io/proposals.ts`: правки и заметки в `.pero/proposals/<id>.json`, поиск фрагмента по контексту (`locateEdit`), `applyProposalEdits`, `decide`. Журнал MCP — `io/mcp-log.ts`. Внешние изменения файлов — `Project.reloadPath(path)`.
- Аналитика — `packages/core/src/analysis`: всё строится из `buildContext(project)` (сцены по порядку + упоминания), дальше `characterUsage`, `worldUsage`, `plotGrid`, `board`, `timeline`, `relationshipGraph`, `glossary`, `manuscriptRibbon` (лента и биты), `continuityReport`, `search`, `overview`. Приложение и MCP используют одни и те же функции.
- Импорт и экспорт — `packages/core/src/exchange`: `parseImport` (.md, .txt, .docx, .fb2, .fb2.zip — `fb2.ts`) → `ImportedBook` → `applyImport`; `exportProject(project, format, { ids, sceneTitles })` (.md, .txt, .docx, .epub, .fb2; `translation` — выгрузка перевода); `zip.ts` — ZIP без зависимостей; `claude.ts` — конфиг Claude Desktop и команда Claude Code; `mcp-clients.ts` — другие программы с ИИ (`MCP_CLIENTS`, `mergeMcpConfig`, `mcpAddCommand`).
- Шаблоны структуры — `packages/core/src/structure/*.json` (`STRUCTURE_TEMPLATES`, `getTemplate`); статистика по дням — `io/stats.ts` (`.pero/stats.json`, пишется при сохранении текста в приложении).
- Перевод — `io/translations.ts`: `translations/<язык>/<сцена>.md`, отпечаток оригинала (`textHash`, состояние missing/stale/done), `writeTranslation`, `translationStatus`, `loadTranslations`. Синхронизация — `io/sync.ts`: копии-конфликты облаков (`findSyncConflicts`, `resolveSyncConflict`), `ensureGitignore`; Git — Rust, `src-tauri/src/git.rs` (`git_status`, `git_init`, `git_set_remote`, `git_sync`).
- Правила письма — `packages/core/src/rules`: одно правило — один файл в `rules/ru/` (английские — `rules/en/`, те же ID; набор по языку книги `rulesFor(settings.language)`) (id, название, объяснение, важность, `check`), список `RU_RULES`, запуск `checkText(text, resolveRuleSettings(settings.rules))`, метрики `sceneMetrics`, автоисправление `fixTypography`. Токенизация и стеммер — `src/text`. Каждое правило: ≥3 теста на срабатывание и ≥2 на отсутствие (`test/rules.test.ts`), и каждое срабатывает на примере (`test/rules-example.test.ts`).
- `apps/desktop` — Tauri 2 + React 18 + Vite + Zustand, CSS-модули. Core подключается из исходников через alias.
- Приложение (`apps/desktop/src`):
  - `store/store.ts` — состояние на Zustand (`createAppStore(deps)`): открытие проекта, черновик сцены, автосохранение (1 с), конфликты с диском, структура, версии. Тестируется на `NodeFsAdapter` (`store.test.ts`); в приложении — `TauriFsAdapter` (`platform/tauri-fs.ts`).
  - `editor/` — CodeMirror 6, подсветка правил (`rule-marks.ts`), проверка в Web Worker (`rules.worker.ts`, задержка 500 мс), `bridge.ts` — выделение и замена текста из инспектора.
  - `components/` — Welcome, Topbar, Binder (дерево со счётчиком предложений), Inspector (вкладки Сцена, Правила, Версии, Claude — `ClaudeTab.tsx`), DiffView, Modal, ConflictDialog.
  - Слежение за папкой: `watchProject` в `platform/native.ts` → `store.syncFromDisk(paths)` (подключено в `App.tsx`).
  - `views/` — виды центральной области (Ctrl+1…7, плюс `search`, `connect` и `sync` вне переключателя): `BoardView`, `GridView`, `CharactersView`, `WorldView`, `TimelineView`, `OverviewView`; `hooks.ts` — `useAnalysis()` (контекст по `rev`) и `useDraft()` (автосохранение форм). Вид хранится в `ui.view`, переход к сцене — `openScene(id)`.
  - `i18n/` — строки интерфейса, только через `t('ключ')`; словари `ru.ts` и `en.ts` (ключи и подстановки сверяет `i18n.test.ts`), язык — `setLang`/`useLang`. Предупреждения аналитики — `warningText(w)` по `w.code`.
  - Поиск (`SearchView`, Ctrl+Shift+F), «Подключить к Claude» (`ConnectView`), диалоги `ImportDialog`/`ExportDialog`. Путь к sidecar — Rust-команда `sidecar_path` (`src-tauri/src/lib.rs`).
  - Контраст палитры (WCAG AA) проверяет `styles/contrast.test.ts`; цвет текста на цвете автора — `readableOn` (`styles/contrast.ts`). Белый текст на акценте не писать: в тёмной теме акцент светлый, есть `--accent-ink`.
  - Параллельный перевод — `editor/TranslationPane.tsx` (`ui.translation`); синхронизация — `views/SyncView.tsx` (`syncConflicts` в store).
  - Телефон: `isMobile()`/`androidBridge()` в `platform/native.ts` (мост `window.PeroAndroid` из `src-tauri/gen/android/.../MainActivity.kt`), узкий экран ≤ 760 px — панели поверх текста (`App.module.css`).
  - Дерево рукописи — одна остановка Tab, по строкам ходят стрелки (`Binder.tsx`, `rowFocus`).
  - Проверить живое окно: Tauri с `additionalBrowserArgs: --remote-debugging-port=…` (через `tauri dev --config <файл>`) и протокол DevTools.
- Изображения и карты — `packages/core/src/io/assets.ts` (проверка формата по сигнатуре, `isAssetPath`) и методы `Project`: `setCharacterImage`/`clearCharacterImage`, `addSceneImage`/`removeSceneImage` (поле сцены `images`, файлы в `assets/scenes/`; в приложении — `components/SceneImages.tsx`), `readAsset`, `maps`, `createMap`, `setMapPin`, `mapsWithPin`, `mapOfPlace`. Файлы — в `assets/`, заменённые уходят в `.pero/trash`. В приложении — `views/images.ts` (`useAssetUrl`, `pickImageFile`) и `views/MapPanel.tsx`; карта выбирается в `ui.worldId` как `map:<id>` (`MAP_PREFIX`).
- Помощник в приложении — ядро `packages/core/src/assistant` (инструменты `ASSISTANT_TOOLS`, `runAssistantTool`, контекст `assistantSystemPrompt`/`focusContext`, `applyAssistantChange`; без сети; руководство по ремеслу — `craft.ts`: памятка в системной инструкции, темы — инструментом `get_craft_guide`; текст берётся из `docs/research/writing-craft.md` командой `pnpm craft-guide` в `craft-guide.gen.ts`, сверку делает `test/craft.test.ts`; цель, конфликт и исход сцены — `propose_scene_meta`, карточка `sceneMeta`; структура — `get_structure`, `propose_synopsis`, `propose_structure`, `propose_shots`); приложение — `apps/desktop/src/assistant`: `claude.ts` (официальный SDK), `local.ts` (OpenAI-совместимый сервер на localhost), `images.ts` (OpenAI, Automatic1111, ComfyUI), `session.ts` (разговор, карточки «Применить/Отклонить», тесты с заглушкой модели), `settings.ts` (ключи в localStorage, запросы через `tauri-plugin-http`); `freevideo.ts` — FreeVideo (картинки H3 Image и виды персонажа из его карточек; запросы через Rust `src-tauri/src/freevideo.rs`, токен читает Rust из папки FreeVideo; окно — `views/FreeVideoViews.tsx`); панель — `components/AssistantPanel.tsx` (`ui.assistant`, Ctrl+J); статус связи и команды LM Studio — `assistant/status.ts`, `components/AssistantStatus.tsx`, Rust `src-tauri/src/lmstudio.rs`. Разрешённые адреса — `capabilities/default.json`.
- `examples/lighthouse` — пример проекта, на нём проверяются правила и MCP.

## Правила

- Сначала core и тесты, потом UI.
- TypeScript strict, без `any` без причины.
- Строки интерфейса — через i18n-ключи (с этапа 8 обязательно; новые экраны сразу пишем через ключи, когда i18n появится).
- Новая зависимость — только если без неё никак; обоснование в отчёте этапа.
- Неясность или противоречие в ТЗ — выбрать разумный вариант и записать в `docs/decisions.md`.
- Этап заканчивается коммитом и коротким отчётом: что сделано, что не вошло, как проверить.
- Никакой телеметрии и сетевых запросов из core и MCP-сервера.

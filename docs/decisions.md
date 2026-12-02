# Решения по ТЗ

Записываем места, где ТЗ неоднозначно или где пришлось выбрать вариант.

## Этап 0

- **pnpm через corepack.** pnpm закреплён в `packageManager` (9.15.4). На машине разработчика нет глобального pnpm, поэтому команды запускаются как `corepack pnpm …`. В CI pnpm ставит `pnpm/action-setup`.
- **Тесты одним запуском.** `pnpm test` — это `vitest run` в корне с `test.projects` (core, mcp-server, desktop). Тесты mcp-server и приложения берут core из исходников через alias, так что `pnpm test` не требует предварительной сборки.
- **Разрешение модулей.** core и mcp-server — `NodeNext` (импорты с `.js`), чтобы собранный сервер запускался обычным `node`. Приложение — `Bundler` (Vite).
- **CI.** Задача `check` (lint, format, typecheck, test, build) на Ubuntu; задача `tauri` компилирует приложение на Ubuntu и Windows без сборки установщиков (`--no-bundle`). Установщики .msi/.AppImage/.deb — на этапе 8, как в ТЗ.
- **Иконка.** Временная иконка (белое перо на чернильно-синем) сгенерирована скриптом и нарезана `tauri icon` из `apps/desktop/app-icon.png`.

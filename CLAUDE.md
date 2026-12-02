# Перо — правила работы для Claude Code

Задание целиком — в [SPEC.md](SPEC.md). Работаем по этапам из раздела 10; следующий этап — только после зелёных тестов и выполненных критериев приёмки текущего.

## Команды

pnpm на этой машине запускается через corepack: `corepack pnpm <…>` (или один раз `corepack enable` с правами администратора, и дальше просто `pnpm`).

- `pnpm install` — зависимости
- `pnpm test` — все тесты (vitest, проекты core, mcp-server, desktop)
- `pnpm build` — сборка всех пакетов (core и mcp-server через tsc, desktop через vite)
- `pnpm lint`, `pnpm typecheck`, `pnpm format` / `pnpm format:check`
- `pnpm desktop` — запустить приложение Tauri в режиме разработки (нужны Rust и MSVC Build Tools)
- `node packages/mcp-server/dist/index.js --project examples/lighthouse` — MCP-сервер после сборки

## Устройство

- `packages/core` — вся доменная логика, без UI и без прямого доступа к `fs`: только через `FsAdapter`. Импорты внутри пакета с расширением `.js` (NodeNext).
  - `model/` — типы и кодеки frontmatter ↔ сущности; `io/` — `Project` (открытие, запись, структура), снапшоты, атомарная запись, frontmatter без потерь.
  - `@pero/core/node` — `NodeFsAdapter` (только для Node: MCP и тесты).
  - Тесты core работают на копии `examples/lighthouse` во временной папке; сам пример тесты не меняют.
- `packages/mcp-server` — stdio-сервер на `@modelcontextprotocol/sdk`. stdout занят протоколом: логи только в stderr.
- `apps/desktop` — Tauri 2 + React 18 + Vite + Zustand, CSS-модули. Core подключается из исходников через alias.
- `examples/lighthouse` — пример проекта, на нём проверяются правила и MCP.

## Правила

- Сначала core и тесты, потом UI.
- TypeScript strict, без `any` без причины.
- Строки интерфейса — через i18n-ключи (с этапа 8 обязательно; новые экраны сразу пишем через ключи, когда i18n появится).
- Новая зависимость — только если без неё никак; обоснование в отчёте этапа.
- Неясность или противоречие в ТЗ — выбрать разумный вариант и записать в `docs/decisions.md`.
- Этап заканчивается коммитом и коротким отчётом: что сделано, что не вошло, как проверить.
- Никакой телеметрии и сетевых запросов из core и MCP-сервера.

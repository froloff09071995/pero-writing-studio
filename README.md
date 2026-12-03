# Перо

Локальная писательская студия. Рукопись (тома → главы → сцены), персонажи, мир, доска, сюжетная сетка, хронология и обзор структуры; проверка текста по правилам письма для русского языка; импорт из .md/.txt/.docx и экспорт в .md/.txt/.docx/.epub. Интерфейс на русском и английском.

Проект — обычная папка с файлами Markdown и `project.json`: его можно хранить в git или в облачной папке и читать без приложения. Никакой телеметрии и облака.

**Claude.** В комплекте MCP-сервер: Claude Desktop или Claude Code читают рукопись, отвечают на вопросы по ней («какие персонажи пропадают дольше всего?») и предлагают правки, которые автор принимает или отклоняет в приложении.

## Установка

Установщики для Windows (.msi), macOS (.dmg, Apple Silicon и Intel), Linux (.deb, .AppImage) и Android (.apk) — в [Releases](../../releases). Как установить и что делать с предупреждениями SmartScreen и Gatekeeper — [docs/install.md](docs/install.md); подпись установщиков — [docs/signing.md](docs/signing.md).

## Разработка

Нужны Node 22+, pnpm (через corepack), для приложения — Rust и [зависимости Tauri](https://tauri.app/start/prerequisites/).

```sh
corepack pnpm install
corepack pnpm test       # тесты
corepack pnpm desktop    # приложение в режиме разработки
```

Остальные команды и устройство кода — в [CLAUDE.md](CLAUDE.md), техническое задание — в [SPEC.md](SPEC.md), принятые решения — в [docs/decisions.md](docs/decisions.md).

Выпуск версии: поднять `version` в `apps/desktop/src-tauri/tauri.conf.json`, закоммитить и отправить тег `vX.Y.Z` — CI соберёт установщики и создаст выпуск.

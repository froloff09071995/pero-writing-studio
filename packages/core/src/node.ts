// Часть core, которой нужен Node.js (node:fs). Отдельная точка входа `@pero/core/node`,
// чтобы приложение в браузерном окружении Tauri не тянуло node-модули.
export { NodeFsAdapter } from './io/node-fs.js';

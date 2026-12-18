import { normalizeRelPath } from './fs.js';

/** Папка изображений проекта: портреты персонажей, карты, изображения сцен. */
export const ASSETS_DIR = 'assets';
export const CHARACTER_ASSETS_DIR = `${ASSETS_DIR}/characters`;
export const MAP_ASSETS_DIR = `${ASSETS_DIR}/maps`;
export const SCENE_ASSETS_DIR = `${ASSETS_DIR}/scenes`;
export const SHOT_ASSETS_DIR = `${ASSETS_DIR}/shots`;

/** Изображения персонажа: портрет и полный рост. */
export const CHARACTER_IMAGE_KINDS = ['portrait', 'fullBody'] as const;
export type CharacterImageKind = (typeof CHARACTER_IMAGE_KINDS)[number];

export const IMAGE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
} as const;
export type ImageExt = keyof typeof IMAGE_TYPES;

/** Предел размера одного изображения. Большая карта мира в хорошем качестве укладывается с запасом. */
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;

export class AssetError extends Error {}

const startsWith = (b: Uint8Array, sig: number[], at = 0): boolean =>
  b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);

/**
 * Формат изображения по сигнатуре в начале файла, а не по расширению:
 * в проект попадают только настоящие PNG, JPEG, WebP и GIF.
 */
export function sniffImage(bytes: Uint8Array): ImageExt | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return 'webp';
  return undefined;
}

/** Проверяет изображение перед записью в проект; возвращает расширение. */
export function checkImage(bytes: Uint8Array): ImageExt {
  if (bytes.length === 0) throw new AssetError('Пустой файл');
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new AssetError(`Изображение больше ${MAX_IMAGE_BYTES / 1024 / 1024} МБ`);
  }
  const ext = sniffImage(bytes);
  if (!ext) throw new AssetError('Поддерживаются изображения PNG, JPEG, WebP и GIF');
  return ext;
}

/** Путь к изображению проекта: только внутри `assets/` и только с известным расширением. */
export function isAssetPath(path: unknown): path is string {
  if (typeof path !== 'string') return false;
  let clean: string;
  try {
    clean = normalizeRelPath(path);
  } catch {
    return false;
  }
  return clean === path && clean.startsWith(`${ASSETS_DIR}/`) && imageMime(clean) !== undefined;
}

/** MIME-тип по расширению пути (для показа изображения в приложении). */
export function imageMime(path: string): string | undefined {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'jpeg') return IMAGE_TYPES.jpg;
  return (IMAGE_TYPES as Record<string, string>)[ext];
}

/** Координата метки на карте: число в пределах 0…1, с точностью до 0,01 %. */
export function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
}

import { imageMime } from '@pero/core';
import { useEffect, useState } from 'react';
import { useApp } from '../store/app-store';

/**
 * Адрес для `<img>`: изображение проекта читается через FsAdapter и показывается как Blob URL.
 * Так не нужен asset-протокол Tauri и доступ к файлам остаётся в пределах проекта.
 */
export function useAssetUrl(path: string | undefined): string | undefined {
  const project = useApp((s) => s.project);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    setUrl(undefined);
    if (!path || !project) return;
    let alive = true;
    let made: string | undefined;
    project
      .readAsset(path)
      .then((bytes) => {
        if (!alive) return;
        made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: imageMime(path) }));
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [project, path]);
  return url;
}

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

export interface PickedImage {
  bytes: Uint8Array;
  /** Имя файла без расширения — подсказка для названия карты. */
  name: string;
}

/** Системный выбор изображения. Отмена — `undefined` (или промис не завершится, если окно закрыли). */
export function pickImageFile(): Promise<PickedImage | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_ACCEPT;
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return resolve(undefined);
      void file
        .arrayBuffer()
        .then((buf) => resolve({ bytes: new Uint8Array(buf), name: file.name.replace(/\.[^.]+$/, '') }));
    });
    input.addEventListener('cancel', () => resolve(undefined));
    input.click();
  });
}

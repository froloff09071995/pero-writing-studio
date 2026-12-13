import type { CharacterImageKind } from '@pero/core';
import { freeVideo } from './freevideo';
import { type AssistantSettings, AssistantError, httpFetch, jsonOrThrow, trimUrl } from './settings';

/** Без надписей, водяных знаков и уродств — общий «негативный» промпт для Stable Diffusion. */
const NEGATIVE = 'text, letters, watermark, signature, logo, frame, deformed, extra fingers, blurry, lowres';

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^,]+,/, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Что рисуем: портрет, персонаж в полный рост или сцену (обстановку) — от этого зависят пропорции. */
export type ImageShape = CharacterImageKind | 'scene';

function size(kind: ImageShape): { width: number; height: number } {
  if (kind === 'portrait') return { width: 768, height: 768 };
  if (kind === 'scene') return { width: 1152, height: 768 };
  return { width: 640, height: 1024 };
}

async function openai(s: AssistantSettings, prompt: string, kind: ImageShape, signal: AbortSignal) {
  const res = await httpFetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.openaiKey.trim()}` },
    body: JSON.stringify({
      model: s.openaiModel.trim() || 'gpt-image-1',
      prompt,
      n: 1,
      size: kind === 'portrait' ? '1024x1024' : kind === 'scene' ? '1536x1024' : '1024x1536',
    }),
    signal,
  });
  const data = await jsonOrThrow<{ data?: { b64_json?: string; url?: string }[] }>(res, 'OpenAI');
  const item = data.data?.[0];
  if (item?.b64_json) return base64ToBytes(item.b64_json);
  if (item?.url) {
    const img = await httpFetch(item.url, { signal });
    if (img.ok) return new Uint8Array(await img.arrayBuffer());
  }
  throw new AssistantError('OpenAI: нет изображения в ответе');
}

/** Automatic1111 и Forge (запуск с `--api`). */
async function a1111(s: AssistantSettings, prompt: string, kind: ImageShape, signal: AbortSignal) {
  const res = await httpFetch(`${trimUrl(s.sdUrl)}/sdapi/v1/txt2img`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, negative_prompt: NEGATIVE, steps: 28, cfg_scale: 6, ...size(kind) }),
    signal,
  });
  const data = await jsonOrThrow<{ images?: string[] }>(res, 'Stable Diffusion');
  if (!data.images?.[0]) throw new AssistantError('Stable Diffusion: нет изображения в ответе');
  return base64ToBytes(data.images[0]);
}

/** Простейший граф ComfyUI: checkpoint → текст → KSampler → декодер → сохранение. */
export function comfyWorkflow(ckpt: string, prompt: string, kind: ImageShape, seed: number) {
  const { width, height } = size(kind);
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: NEGATIVE, clip: ['1', 1] } },
    '4': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
    '5': {
      class_type: 'KSampler',
      inputs: {
        model: ['1', 0],
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['4', 0],
        seed,
        steps: 28,
        cfg: 6,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
      },
    },
    '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    '7': { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: 'pero' } },
  };
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('aborted', 'AbortError'));
    });
  });

async function comfy(s: AssistantSettings, prompt: string, kind: ImageShape, signal: AbortSignal) {
  const base = trimUrl(s.sdUrl);
  let ckpt = s.comfyCheckpoint.trim();
  if (!ckpt) {
    const info = await jsonOrThrow<Record<string, { input?: { required?: { ckpt_name?: [string[]] } } }>>(
      await httpFetch(`${base}/object_info/CheckpointLoaderSimple`, { signal }),
      'ComfyUI',
    );
    ckpt = info.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0]?.[0] ?? '';
    if (!ckpt) throw new AssistantError('ComfyUI: не установлено ни одной модели (checkpoint)');
  }
  const seed = Math.floor(Math.random() * 2 ** 31);
  const queued = await jsonOrThrow<{ prompt_id?: string }>(
    await httpFetch(`${base}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: comfyWorkflow(ckpt, prompt, kind, seed) }),
      signal,
    }),
    'ComfyUI',
  );
  const id = queued.prompt_id;
  if (!id) throw new AssistantError('ComfyUI: задача не принята');
  type Hist = Record<
    string,
    { outputs?: Record<string, { images?: { filename: string; subfolder: string; type: string }[] }> }
  >;
  for (let i = 0; i < 600; i++) {
    await sleep(1000, signal);
    const hist = await jsonOrThrow<Hist>(await httpFetch(`${base}/history/${id}`, { signal }), 'ComfyUI');
    const img = Object.values(hist[id]?.outputs ?? {}).flatMap((o) => o.images ?? [])[0];
    if (!img) continue;
    const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder, type: img.type });
    const res = await httpFetch(`${base}/view?${q}`, { signal });
    if (!res.ok) throw new AssistantError(`ComfyUI: HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  throw new AssistantError('ComfyUI: не дождались изображения');
}

/** Создать изображение выбранным в настройках способом. */
export async function generateImage(
  s: AssistantSettings,
  prompt: string,
  kind: ImageShape,
  signal: AbortSignal,
): Promise<Uint8Array> {
  try {
    switch (s.image) {
      case 'openai':
        return await openai(s, prompt, kind, signal);
      case 'a1111':
        return await a1111(s, prompt, kind, signal);
      case 'comfyui':
        return await comfy(s, prompt, kind, signal);
      case 'freevideo':
        return await freeVideo.image(prompt, kind, signal);
      default:
        throw new AssistantError('none');
    }
  } catch (e) {
    if (e instanceof TypeError) throw new AssistantError(`${s.image}: нет связи с сервером`);
    throw e;
  }
}

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AssetError,
  MAX_IMAGE_BYTES,
  Project,
  ProjectError,
  checkImage,
  clampUnit,
  imageMime,
  isAssetPath,
  sniffImage,
} from '../src/index.js';
import { exampleCopy } from './helpers.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2]);
const GIF = new TextEncoder().encode('GIF89a....');
const WEBP = new Uint8Array([
  ...new TextEncoder().encode('RIFF'),
  0,
  0,
  0,
  0,
  ...new TextEncoder().encode('WEBPVP8 '),
]);

async function open() {
  const { dir, fs } = await exampleCopy();
  return { dir, p: await Project.open(fs) };
}

describe('изображения: проверки', () => {
  it('формат определяется по сигнатуре, а не по имени', () => {
    expect(sniffImage(PNG)).toBe('png');
    expect(sniffImage(JPG)).toBe('jpg');
    expect(sniffImage(GIF)).toBe('gif');
    expect(sniffImage(WEBP)).toBe('webp');
    expect(sniffImage(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeUndefined();
    expect(() => checkImage(new Uint8Array())).toThrow(AssetError);
    expect(() => checkImage(new TextEncoder().encode('MZ executable'))).toThrow(AssetError);
    const huge = new Uint8Array(MAX_IMAGE_BYTES + 1);
    huge.set(PNG);
    expect(() => checkImage(huge)).toThrow(/МБ/);
  });

  it('путь к изображению — только внутри assets/ и с известным расширением', () => {
    expect(isAssetPath('assets/characters/ch_a-portrait-x.png')).toBe(true);
    expect(isAssetPath('assets/maps/m_1.JPEG')).toBe(true);
    expect(isAssetPath('assets/../project.json')).toBe(false);
    expect(isAssetPath('scenes/s1.md')).toBe(false);
    expect(isAssetPath('assets/x.svg')).toBe(false);
    expect(isAssetPath('/etc/passwd.png')).toBe(false);
    expect(isAssetPath('assets\\x.png')).toBe(false);
    expect(imageMime('a/b.webp')).toBe('image/webp');
    expect(clampUnit(1.7)).toBe(1);
    expect(clampUnit(-2)).toBe(0);
    expect(clampUnit(Number.NaN)).toBe(0);
    expect(clampUnit(0.123456)).toBe(0.1235);
  });
});

describe('изображения персонажей', () => {
  it('портрет и полный рост пишутся в assets/characters и в frontmatter', async () => {
    const { dir, p } = await open();
    const id = [...p.characters.keys()][0]!;
    const c = await p.setCharacterImage(id, 'portrait', PNG);
    expect(c.portrait).toMatch(new RegExp(`^assets/characters/${id}-portrait-[a-z0-9]+\\.png$`));
    const full = await p.setCharacterImage(id, 'fullBody', JPG);
    expect(full.fullBody).toMatch(/-full-[a-z0-9]+\.jpg$/);
    expect(await p.readAsset(c.portrait!)).toEqual(PNG);

    const md = await fsp.readFile(path.join(dir, `characters/${id}.md`), 'utf8');
    expect(md).toContain(`portrait: ${c.portrait}`);
    expect(md).toContain(`fullBody: ${full.fullBody}`);

    const again = await Project.open(p.fs);
    expect(again.characters.get(id)?.portrait).toBe(c.portrait);
    expect(again.characters.get(id)?.fullBody).toBe(full.fullBody);
  });

  it('замена и удаление переносят прежний файл в корзину', async () => {
    const { dir, p } = await open();
    const id = [...p.characters.keys()][0]!;
    const first = (await p.setCharacterImage(id, 'portrait', PNG)).portrait!;
    const second = (await p.setCharacterImage(id, 'portrait', GIF)).portrait!;
    expect(second).not.toBe(first);
    expect(await p.fs.exists(first)).toBe(false);
    const trash = await fsp.readdir(path.join(dir, '.pero/trash'));
    expect(trash).toContain(first.split('/').pop());

    const cleared = await p.clearCharacterImage(id, 'portrait');
    expect(cleared.portrait).toBeUndefined();
    expect(await p.fs.exists(second)).toBe(false);
    const md = await fsp.readFile(path.join(dir, `characters/${id}.md`), 'utf8');
    expect(md).not.toContain('portrait:');
  });

  it('не принимает не-изображения и не читает файлы вне assets/', async () => {
    const { p } = await open();
    const id = [...p.characters.keys()][0]!;
    await expect(p.setCharacterImage(id, 'portrait', new TextEncoder().encode('hello'))).rejects.toThrow(
      AssetError,
    );
    await expect(p.readAsset('project.json')).rejects.toThrow(ProjectError);
    await expect(p.readAsset('assets/../project.json')).rejects.toThrow(ProjectError);
    await expect(p.setCharacterImage('ch_nope', 'portrait', PNG)).rejects.toThrow(ProjectError);
  });
});

describe('карты мест', () => {
  it('карта с метками хранится в project.json и переживает переоткрытие', async () => {
    const { p } = await open();
    const places = [...p.world.values()].filter((w) => w.type === 'place');
    const [a, b] = places;
    expect(a && b).toBeTruthy();
    const map = await p.createMap('  Остров  ', PNG);
    expect(map.id).toMatch(/^m_/);
    expect(map.name).toBe('Остров');
    expect(map.image).toMatch(new RegExp(`^assets/maps/${map.id}-[a-z0-9]+\\.png$`));

    await p.setMapPin(map.id, a!.id, 0.25, 0.5);
    await p.setMapPin(map.id, b!.id, 1.4, -1);
    await p.setMapPin(map.id, a!.id, 0.3, 0.6); // перенос, а не вторая метка
    await p.updateMap(map.id, { name: 'Остров Северный', placeId: b!.id });

    const again = await Project.open(p.fs);
    const m = again.getMap(map.id)!;
    expect(m.name).toBe('Остров Северный');
    expect(m.pins).toEqual([
      { worldId: a!.id, x: 0.3, y: 0.6 },
      { worldId: b!.id, x: 1, y: 0 },
    ]);
    expect(again.mapsWithPin(a!.id).map((x) => x.id)).toEqual([map.id]);
    expect(again.mapOfPlace(b!.id)?.id).toBe(map.id);

    await again.removeMapPin(map.id, a!.id);
    await again.updateMap(map.id, { placeId: null });
    expect(again.getMap(map.id)!.pins.map((x) => x.worldId)).toEqual([b!.id]);
    expect(again.getMap(map.id)!.placeId).toBeUndefined();
  });

  it('замена изображения сохраняет метки, удаление карты уносит файл в корзину', async () => {
    const { p } = await open();
    const place = [...p.world.values()][0]!;
    const map = await p.createMap('Карта', PNG);
    await p.setMapPin(map.id, place.id, 0.1, 0.2);
    const old = map.image;
    await p.replaceMapImage(map.id, JPG);
    const m = p.getMap(map.id)!;
    expect(m.image).toMatch(/\.jpg$/);
    expect(m.pins).toHaveLength(1);
    expect(await p.fs.exists(old)).toBe(false);

    await p.deleteMap(map.id);
    expect(p.maps).toEqual([]);
    expect(await p.fs.exists(m.image)).toBe(false);
  });

  it('метка только для существующей записи мира; повреждённые карты пропускаются', async () => {
    const { p } = await open();
    const map = await p.createMap('Карта', PNG);
    await expect(p.setMapPin(map.id, 'w_nope', 0.5, 0.5)).rejects.toThrow(ProjectError);
    await expect(p.setMapPin('m_nope', [...p.world.keys()][0]!, 0.5, 0.5)).rejects.toThrow(ProjectError);

    const raw = JSON.parse(await p.fs.readText('project.json'));
    raw.maps.push(
      'мусор',
      { id: '../x', image: 'a.png' },
      { id: 'm_ok', image: 'assets/maps/x.png', pins: [{ worldId: 'w', x: 'a' }] },
    );
    await p.fs.writeText('project.json', JSON.stringify(raw));
    const again = await Project.open(p.fs);
    expect(again.maps.map((m) => m.id)).toEqual([map.id, 'm_ok']);
    expect(again.getMap('m_ok')!.pins).toEqual([]);
    expect(again.getMap('m_ok')!.name).toBe('m_ok');
  });
});

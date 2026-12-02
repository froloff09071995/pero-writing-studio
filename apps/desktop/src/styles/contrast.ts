/** Контраст цветов по WCAG 2.x: проверка палитры и выбор цвета текста на цвете автора (арки). */

/** `#rgb` или `#rrggbb` → [r, g, b] в 0…255; иначе undefined. */
export function parseHex(hex: string): [number, number, number] | undefined {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Отношение контрастов двух цветов (1…21). */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) throw new Error(`Не цвет: ${ca ? b : a}`);
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Цвет текста (почти чёрный или белый), который лучше читается на фоне `bg`. */
export function readableOn(bg: string): string {
  if (!parseHex(bg)) return 'var(--accent-ink)';
  return contrastRatio(bg, '#ffffff') >= contrastRatio(bg, '#1a1a1a') ? '#ffffff' : '#1a1a1a';
}

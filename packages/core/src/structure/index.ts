import heroJourney from './hero_journey.json' with { type: 'json' };
import saveTheCat from './save_the_cat.json' with { type: 'json' };
import sevenPoint from './seven_point.json' with { type: 'json' };
import threeAct from './three_act.json' with { type: 'json' };

/** Текст на языках интерфейса. */
export interface Localized {
  ru: string;
  en: string;
}

export interface Beat {
  id: string;
  /** Идеальное положение в процентах от длины рукописи. */
  at: number;
  name: Localized;
  hint: Localized;
}

export interface StructureTemplate {
  id: string;
  name: Localized;
  beats: Beat[];
}

/** Шаблоны структуры (SPEC 4.7). Данные — в `structure/*.json`. */
export const STRUCTURE_TEMPLATES: readonly StructureTemplate[] = [
  threeAct,
  saveTheCat,
  heroJourney,
  sevenPoint,
];

export function getTemplate(id: string | undefined): StructureTemplate | undefined {
  return id ? STRUCTURE_TEMPLATES.find((t) => t.id === id) : undefined;
}

/** Название на нужном языке (русский — по умолчанию). */
export function localized(x: Localized, lang = 'ru'): string {
  return lang === 'en' ? x.en : x.ru;
}

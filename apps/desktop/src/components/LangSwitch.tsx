import { LANGS, setLang, t, useLang } from '../i18n';

/** Переключатель языка интерфейса (русский / английский). Выбор запоминается. */
export function LangSwitch() {
  const lang = useLang();
  const next = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]!;
  return (
    <button
      className="icon-btn"
      onClick={() => setLang(next)}
      title={t('top.lang')}
      aria-label={t('top.lang')}
      data-lang={lang}
    >
      {lang.toUpperCase()}
    </button>
  );
}

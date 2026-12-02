import { countWords } from '@pero/core';
import styles from './App.module.css';

// Этап 0: пустая оболочка с раскладкой «дерево — вид — инспектор».
// Строки интерфейса уйдут в i18n-ключи на этапе 8.
export function App() {
  const sample = 'Свет на маяке погас в начале третьего ночи.';
  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <span className={styles.title}>Перо</span>
      </header>
      <aside className={styles.left} aria-label="Рукопись" />
      <main className={styles.center}>
        <div className={styles.empty}>
          <p>Откройте папку проекта или пример «Маяк на Северном мысу».</p>
          <p className={styles.muted}>
            Проверка core: «{sample}» — {countWords(sample)} слов.
          </p>
        </div>
      </main>
      <aside className={styles.right} aria-label="Инспектор" />
    </div>
  );
}

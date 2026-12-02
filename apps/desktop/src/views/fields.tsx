import { useEffect, useState } from 'react';
import { splitList } from './hooks';
import styles from './Views.module.css';

/** Пустая строка → поле убирается из файла. */
export const opt = (v: string): string | undefined => (v.trim() === '' ? undefined : v);

/** Поле «список через запятую»: пока автор печатает, запятые и пробелы не съедаются. */
export function ListInput({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string[];
  onChange(v: string[]): void;
  label: string;
  placeholder?: string;
}) {
  const [text, setText] = useState(value.join(', '));
  useEffect(() => {
    setText((cur) => (splitList(cur).join('\u0000') === value.join('\u0000') ? cur : value.join(', ')));
  }, [value]);
  return (
    <label className={`${styles.field} ${styles.wide}`}>
      <span>{label}</span>
      <input
        type="text"
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          onChange(splitList(e.target.value));
        }}
      />
    </label>
  );
}

export function TextField({
  label,
  value,
  onChange,
  multiline,
  wide,
  placeholder,
}: {
  label: string;
  value: string | undefined;
  onChange(v: string | undefined): void;
  multiline?: boolean;
  wide?: boolean;
  placeholder?: string;
}) {
  return (
    <label className={`${styles.field} ${wide || multiline ? styles.wide : ''}`}>
      <span>{label}</span>
      {multiline ? (
        <textarea
          rows={3}
          value={value ?? ''}
          placeholder={placeholder}
          onChange={(e) => onChange(opt(e.target.value))}
        />
      ) : (
        <input
          type="text"
          value={value ?? ''}
          placeholder={placeholder}
          onChange={(e) => onChange(opt(e.target.value))}
        />
      )}
    </label>
  );
}

import { describe, expect, it } from 'vitest';
import { ArgsError, parseArgs } from './args.js';

describe('parseArgs', () => {
  it('разбирает один проект и флаги', () => {
    expect(parseArgs(['--project', '/a/Роман', '--readonly'])).toEqual({
      projects: ['/a/Роман'],
      readonly: true,
      directEdits: false,
    });
  });

  it('принимает несколько проектов и папку проектов', () => {
    const o = parseArgs(['--project', 'a', '--project', 'b', '--projects-dir', 'c', '--direct-edits']);
    expect(o.projects).toEqual(['a', 'b']);
    expect(o.projectsDir).toBe('c');
    expect(o.directEdits).toBe(true);
  });

  it('требует хотя бы один проект', () => {
    expect(() => parseArgs([])).toThrow(ArgsError);
  });

  it('отклоняет --readonly вместе с --direct-edits', () => {
    expect(() => parseArgs(['--project', 'a', '--readonly', '--direct-edits'])).toThrow(ArgsError);
  });

  it('отклоняет неизвестные аргументы и пропущенный путь', () => {
    expect(() => parseArgs(['--project'])).toThrow(ArgsError);
    expect(() => parseArgs(['--foo'])).toThrow(ArgsError);
  });
});

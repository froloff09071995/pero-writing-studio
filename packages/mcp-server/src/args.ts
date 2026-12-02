export interface ServerOptions {
  projects: string[];
  projectsDir?: string;
  readonly: boolean;
  directEdits: boolean;
}

export class ArgsError extends Error {}

/** Разбирает аргументы `pero-mcp --project <путь> [--project …] [--projects-dir <путь>] [--readonly] [--direct-edits]`. */
export function parseArgs(argv: string[]): ServerOptions {
  const opts: ServerOptions = { projects: [], readonly: false, directEdits: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new ArgsError(`После ${arg} нужен путь`);
      return v;
    };
    switch (arg) {
      case '--project':
        opts.projects.push(next());
        break;
      case '--projects-dir':
        opts.projectsDir = next();
        break;
      case '--readonly':
        opts.readonly = true;
        break;
      case '--direct-edits':
        opts.directEdits = true;
        break;
      default:
        throw new ArgsError(`Неизвестный аргумент: ${arg}`);
    }
  }
  if (opts.projects.length === 0 && !opts.projectsDir) {
    throw new ArgsError('Укажите --project <путь> или --projects-dir <путь>');
  }
  if (opts.readonly && opts.directEdits) {
    throw new ArgsError('--readonly и --direct-edits нельзя использовать вместе');
  }
  return opts;
}

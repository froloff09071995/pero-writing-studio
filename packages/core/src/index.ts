export const CORE_VERSION = '0.0.0';

export * from './model/types.js';
export * from './model/ids.js';
export * from './model/codec.js';
export { countWords } from './analysis/words.js';
export * from './io/fs.js';
export { writeAtomic } from './io/atomic.js';
export { type MdFile, FrontmatterError, parseMd, serializeMd } from './io/frontmatter.js';
export * from './io/snapshots.js';
export * from './io/project.js';
export { deepEqual } from './util/equal.js';

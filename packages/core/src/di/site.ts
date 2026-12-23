/**
 * Where a registration was made: the first stack frame outside the
 * container's own modules, as `file:line:column`, relative to the working
 * directory when it is under it. The stack is captured when registering but
 * only formatted when an error asks for `location`. Capturing it still takes
 * microseconds, so nothing that runs on every request makes a `Site`.
 */
export class Site {
  readonly #error: Error;
  #location: string | undefined | null = null;

  constructor() {
    // Made here rather than in a field initializer: Bun reports an
    // initializer's frame as `unknown:1:1`-style, not as this file, so it
    // would be taken for the caller.
    this.#error = new Error();
  }

  /** `undefined` when the runtime gives no usable stack. */
  get location(): string | undefined {
    if (this.#location === null) this.#location = locate(this.#error.stack);
    return this.#location;
  }
}

function locate(stack: string | undefined): string | undefined {
  if (stack === undefined) return undefined;
  for (const line of stack.split('\n').slice(1)) {
    const location = FRAME.exec(line)?.[1];
    if (location === undefined) continue;
    const file = toPath(location);
    if (
      file.startsWith('node:') ||
      OWN_DIRS.some((dir) => file.startsWith(dir))
    )
      continue;
    return relative(file);
  }
  return undefined;
}

/** A V8 frame's `file:line:column`, with or without a function name. */
const FRAME = /^\s*at (?:.*\()?(.+?:\d+:\d+)\)?$/;

/**
 * The directory of the container's modules, as a path: where this module is,
 * and where stack traces say it is. They differ when the runtime applies
 * source maps (Deno always, Node with `--enable-source-maps`): frames of the
 * built `dist/di/*.js` then name `src/di/*.ts`.
 */
const OWN_DIRS = [
  toPath(new URL('.', import.meta.url).href),
  ...reportedDir(new Error().stack),
];

function reportedDir(stack: string | undefined): string[] {
  const location = FRAME.exec(stack?.split('\n')[1] ?? '')?.[1];
  if (location === undefined) return [];
  const file = toPath(location);
  const slash = file.lastIndexOf('/');
  return slash > 0 ? [file.slice(0, slash + 1)] : [];
}

function toPath(location: string): string {
  return location.startsWith('file://')
    ? decodeURIComponent(new URL(location).pathname)
    : location;
}

function relative(file: string): string {
  const cwd = (
    globalThis as { process?: { cwd?: () => string } }
  ).process?.cwd?.();
  return cwd !== undefined && file.startsWith(`${cwd}/`)
    ? file.slice(cwd.length + 1)
    : file;
}

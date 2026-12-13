export interface Example {
  /** Where the block starts, such as `docs/routing.md:12`. */
  readonly name: string;
  /** `name` as a file name. */
  readonly id: string;
  /** The block's code, as a module. */
  readonly code: string;
  /** False for a block marked `no-run`. */
  readonly run: boolean;
}

export function docFiles(root: string): string[];
export function extractExamples(root: string, doc: string): Example[];

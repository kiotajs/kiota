// Moves each route's options before its handler, as kiota 0.13 takes them:
//
//   app.post('/users', service(CreateUser), { body: NewUser })
//   app.post('/users', { body: NewUser }, service(CreateUser))
//
// Run it in your project, which needs `typescript` installed, and format the
// files after it:
//
//   node route-options.mjs src test
//
// It changes calls that end in a route's options written out as an object.
// It lists those that end in anything else, such as a variable or an object
// of nothing but spreads, for you to look at: it can't tell options from a handler, or a route from a call of
// another library's, there.
import console from 'node:console';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);
const OPTIONS = new Set([
  'interceptors',
  'body',
  'query',
  'params',
  'bodyLimit',
  'responses',
  'docs',
]);
const SOURCE = /(?<!\.d)\.[cm]?[jt]sx?$/;

/**
 * `text` with the options of its routes moved, and the lines of the calls
 * left for a person to look at.
 *
 * @param {string} text
 * @param {string} [name] Its file's name, which says whether it has JSX.
 * @returns {{ text: string, unsure: number[] }}
 */
export function moveOptions(text, name = 'file.ts') {
  for (;;) {
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    const unsure = [];
    let next = '';
    let from = 0;
    const visit = (node) => {
      const [handler, options] = routeArguments(node);
      if (options === undefined) {
        ts.forEachChild(node, visit);
        return;
      }
      if (!isOptions(options)) {
        const { line } = file.getLineAndCharacterOfPosition(options.getStart());
        unsure.push(line + 1);
        ts.forEachChild(node, visit);
        return;
      }
      const [first, second] = [startOf(handler, text), startOf(options, text)];
      next += text.slice(from, first);
      next += text.slice(second, options.end);
      next += text.slice(handler.end, second);
      next += text.slice(first, handler.end);
      from = options.end;
    };
    visit(file);
    if (from === 0) return { text, unsure };
    // Again, for a route inside what was moved.
    text = next + text.slice(from);
  }
}

/** The handler and what follows it, when `node` adds a route with the handler first. */
function routeArguments(node) {
  if (!ts.isCallExpression(node)) return [];
  if (!ts.isPropertyAccessExpression(node.expression)) return [];
  const method = node.expression.name.text;
  const at = METHODS.has(method) ? 1 : method === 'route' ? 2 : undefined;
  if (at === undefined || node.arguments.length !== at + 2) return [];
  const [handler, options] = node.arguments.slice(at);
  // The new order already, or a call of another library's.
  if (isFunction(options) || !isHandler(handler)) return [];
  return [handler, options];
}

function isFunction(node) {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

/**
 * Whether `node` is an object with nothing in it but a route's options.
 * What a spread (`...shared`) adds isn't known, so it counts only beside
 * an option that is written out.
 */
function isOptions(node) {
  if (!ts.isObjectLiteralExpression(node)) return false;
  const named = node.properties.filter((one) => !ts.isSpreadAssignment(one));
  if (named.length === 0) return node.properties.length === 0;
  return named.every(({ name }) => OPTIONS.has(name?.getText()));
}

/** Whether `node` may be a handler: anything but an object without a `handle`. */
function isHandler(node) {
  if (!ts.isObjectLiteralExpression(node)) return true;
  return node.properties.some(({ name }) => name?.getText() === 'handle');
}

/** Where `node` starts, with the comments on the lines above it. */
function startOf(node, text) {
  const comments = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [];
  const own = comments.find(({ pos }) =>
    text.slice(node.getFullStart(), pos).includes('\n'),
  );
  return own?.pos ?? node.getStart();
}

/** The source files at `path`: itself, or those in the folder. */
function* filesAt(path) {
  if (!statSync(path).isDirectory()) {
    yield path;
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const inside = join(path, entry.name);
    if (entry.isDirectory()) yield* filesAt(inside);
    else if (SOURCE.test(entry.name)) yield inside;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const paths = process.argv.slice(2);
  if (paths.length === 0) {
    console.error('Usage: node route-options.mjs <file or folder>...');
    process.exit(1);
  }
  for (const path of paths.flatMap((given) => [...filesAt(given)])) {
    const before = readFileSync(path, 'utf8');
    const { text, unsure } = moveOptions(before, path);
    if (text !== before) {
      writeFileSync(path, text);
      console.log(`changed ${path}`);
    }
    for (const line of unsure) console.log(`look at ${path}:${line}`);
  }
}

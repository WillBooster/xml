import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, expect, test } from 'vitest';

const rootDirPath = path.resolve(import.meta.dirname, '../..');
const consumerDirPath = path.join(rootDirPath, '.tmp/test-package');

const PROGRAM = `
const document = parse('<a b="1">c</a>');
process.stdout.write(stringify(document) + getText(findChild(document, 'a')));
try {
  parse('<a>');
} catch (error) {
  process.stdout.write(String(error instanceof XmlParseError));
}
`;
const PROGRAM_OUTPUT = '<a b="1">c</a>ctrue';

beforeAll(() => {
  const packageDirPath = path.join(consumerDirPath, 'node_modules/@willbooster/xml');
  fs.rmSync(consumerDirPath, { force: true, recursive: true });
  fs.mkdirSync(packageDirPath, { recursive: true });
  // Without its own package scope, this directory would resolve the package name to the repository itself.
  fs.writeFileSync(path.join(consumerDirPath, 'package.json'), '{"type":"module"}');
  run('bun', ['run', 'build'], rootDirPath);
  run('bun', ['pm', 'pack', '--ignore-scripts', '--filename', path.join(consumerDirPath, 'package.tgz')], rootDirPath);
  run('tar', ['-xzf', 'package.tgz', '-C', packageDirPath, '--strip-components=1'], consumerDirPath);
}, 120_000);

afterAll(() => {
  fs.rmSync(consumerDirPath, { force: true, recursive: true });
});

test.each(['node', 'bun'])('the published package runs in %s as ESM and CommonJS', (runtime) => {
  const names = '{ findChild, getText, parse, stringify, XmlParseError }';
  fs.writeFileSync(path.join(consumerDirPath, 'main.mjs'), `import ${names} from '@willbooster/xml';${PROGRAM}`);
  fs.writeFileSync(path.join(consumerDirPath, 'main.cjs'), `const ${names} = require('@willbooster/xml');${PROGRAM}`);
  expect(run(runtime, ['main.mjs'], consumerDirPath)).toBe(PROGRAM_OUTPUT);
  expect(run(runtime, ['main.cjs'], consumerDirPath)).toBe(PROGRAM_OUTPUT);
});

test('the published types tell nodes apart', () => {
  fs.writeFileSync(
    path.join(consumerDirPath, 'types.ts'),
    `import type { XmlElement, XmlNode } from '@willbooster/xml';
import { findChild, parse, stringify } from '@willbooster/xml';

export const text: XmlNode = { type: 'text', value: 'a' };
export const element: XmlElement = { type: 'element', name: 'a', attributes: { b: '1' }, children: [text] };
stringify({ type: 'document', children: [element] });
export const id: string | undefined = findChild(parse(stringify(element)), 'a')?.attributes['id'];
export function read(node: XmlNode): string {
  return node.type === 'element' ? node.name : node.type === 'processing-instruction' ? node.target : node.value;
}
// @ts-expect-error -- A CDATA section cannot surround the root element.
stringify({ type: 'document', children: [{ type: 'cdata', value: '' }] });
// @ts-expect-error -- A text has no name.
export const invalid: XmlNode = { type: 'text', name: 'a' };
`
  );
  typeCheck('types.ts');
});

test('the source uses only standard ECMAScript APIs', () => {
  typeCheck(path.join(rootDirPath, 'src/index.ts'));
});

function typeCheck(filePath: string): void {
  // `types` and `lib` leave out the declarations of Node.js, Bun, and the DOM.
  const options = ['--ignoreConfig', '--noEmit', '--strict', '--types', '', '--lib', 'es2022', '--target', 'es2022'];
  const tscPath = path.join(rootDirPath, 'node_modules/.bin/tsc');
  run(tscPath, [...options, '--module', 'nodenext', filePath], consumerDirPath);
}

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

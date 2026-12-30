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
// Reports the bytes per document that stay in use when only one string of each document is kept.
const MEMORY_PROGRAM = `
import { parse } from '@willbooster/xml';
import { measureHeap } from 'HEAP_MODULE';
const readers = {
  name: (root) => root.name,
  attributeName: (root) => Object.keys(root.attributes)[0],
  attributeValue: (root) => Object.values(root.attributes)[0],
  text: (root) => root.children[0].value,
  decodedText: (root) => root.children[1].children[0].value,
  longText: (root) => root.children[2].children[0].value,
  cdata: (root) => root.children[3].value,
  comment: (root) => root.children[4].value,
  target: (root) => root.children[5].target,
  data: (root) => root.children[5].data,
  shortText: (root) => root.children[6].children[0].value,
};
const usage = {};
for (const [name, read] of Object.entries(readers)) {
  const kept = [];
  const start = measureHeap();
  for (let i = 0; i < 20; i++) {
    // All contents differ, since equal ones could share a string that is not a slice.
    const id = i + '-of-a-longer-text';
    kept.push(read(parse(
      '<name' + id + ' '.repeat(200_000) + 'key' + id + '="value' + id + '">text' + id + '<b>&lt;' + id + '</b><c>' +
      id.repeat(9) + '</c><![CDATA[cdata' + id + ']]><!--comment' + id + '--><?target' + id + ' data' + id + '?><d>row-' + i +
      '</d></name' + id + '>'
    ).children[0]));
  }
  usage[name] = Math.round((measureHeap() - start) / kept.length);
}
const kept = [];
const start = measureHeap();
for (let i = 0; i < 20; i++) {
  const message = '<a>short message ' + i + '</a>';
  const batch = ' '.repeat(200_000) + message;
  batch.charCodeAt(0);
  kept.push(parse(batch.slice(-message.length)).children[0].children[0].value);
}
usage.sliceOfLargeString = Math.round((measureHeap() - start) / kept.length);
process.stdout.write(JSON.stringify(usage));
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

test.each([
  ['node', ['--expose-gc'], 'export const measureHeap = () => (gc(), process.memoryUsage().heapUsed);'],
  [
    'bun',
    [],
    `import * as jsc from 'bun:jsc'; export const measureHeap = () => (Bun.gc(true), jsc.heapStats().heapSize);`,
  ],
])(
  'a string kept from a tree does not keep the input in memory in %s',
  (runtime, args, heapModule) => {
    fs.writeFileSync(path.join(consumerDirPath, 'heap.mjs'), heapModule);
    fs.writeFileSync(path.join(consumerDirPath, 'memory.mjs'), MEMORY_PROGRAM.replace('HEAP_MODULE', './heap.mjs'));
    const usage = JSON.parse(run(runtime, [...args, 'memory.mjs'], consumerDirPath)) as Record<string, number>;
    expect(Object.entries(usage).filter(([, bytes]) => bytes > 50_000)).toEqual([]);
  },
  60_000
);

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
  const configPath = path.join(consumerDirPath, 'tsconfig.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        noEmit: true,
        strict: true,
        types: [],
        lib: ['es2022'],
        target: 'es2022',
        module: 'nodenext',
      },
      files: [path.resolve(consumerDirPath, filePath)],
    })
  );
  run('bun', ['check', '--no-script', '--project', configPath], consumerDirPath);
}

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

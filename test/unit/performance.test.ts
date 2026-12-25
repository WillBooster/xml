import { expect, test } from 'vitest';

import { findDescendants, getText, parse, stringify, XmlParseError } from '../../src/index.js';

const SCALE = 10;

test.each<[string, (size: number) => string, 'malformed'?]>([
  ['many elements', (size) => `<a>${'<b c="d">e</b>\r\n'.repeat(size)}</a>`],
  ['many attributes', (size) => `<a ${Array.from({ length: size }, (_, i) => `b${i}="${i}"`).join(' ')}/>`],
  ['many references', (size) => `<a b="${'&amp;&#10;'.repeat(size)}">${'&lt;c'.repeat(size)}</a>`],
  ['many comments and CDATA sections', (size) => `<a>${'<!-- - --><![CDATA[]]]]>'.repeat(size)}</a>`],
  ['many nodes before the root element', (size) => `${'<!--b-->\n<?c?>'.repeat(size)}<a/>`],
  ['deep nesting repeatedly', (size) => `<a>${('<b>'.repeat(500) + '</b>'.repeat(500)).repeat(size / 500)}</a>`],
  ['long names', (size) => `<${'a'.repeat(size * 10)}/>`],
  ['much whitespace', (size) => `<a${' '.repeat(size * 5)}b${'\t'.repeat(size * 5)}=""></a${'\n'.repeat(size * 5)}>`],
  ['an unclosed tag after many lines', (size) => `<a>${'\r\n'.repeat(size * 5)}<b`, 'malformed'],
  ['an unfinished reference', (size) => `<a>&${'b'.repeat(size * 10)}</a>`, 'malformed'],
  ['an unfinished numeric reference', (size) => `<a>&#${'1'.repeat(size * 10)}</a>`, 'malformed'],
  ['an unfinished XML declaration', (size) => `<?xml${' '.repeat(size * 10)}`, 'malformed'],
  ['many unclosed openings', (size) => `<a>${'<!-- <![CDATA[ <?b '.repeat(size)}`, 'malformed'],
])(
  'reads and writes %s in linear time',
  (_, createInput, malformed) => {
    const [small, large] = [createInput(10_000), createInput(10_000 * SCALE)];
    // Also warms up, and makes sure that the times are those of the intended path.
    expect([small, large].map(readAndWrite)).toEqual([!malformed, !malformed]);
    const smallTime = measure(() => readAndWrite(small));
    const largeTime = measure(() => readAndWrite(large));
    // Quadratic time would multiply the time by SCALE ** 2. The added milliseconds absorb timer and GC noise.
    expect(largeTime).toBeLessThan((smallTime + 2) * SCALE * 4);
  },
  60_000
);

/** Returns whether the input is well-formed. Finding the position of an error must take linear time too. */
function readAndWrite(input: string): boolean {
  let document;
  try {
    document = parse(input);
  } catch (error) {
    if (error instanceof XmlParseError) return false;
    throw error;
  }
  stringify(document);
  findDescendants(document, 'b');
  getText(document);
  return true;
}

/** The least CPU milliseconds of several runs. Unlike elapsed time, it leaves out waiting for other processes. */
function measure(run: () => void): number {
  return Math.min(
    ...Array.from({ length: 5 }, () => {
      const start = process.cpuUsage();
      run();
      const { system, user } = process.cpuUsage(start);
      return (system + user) / 1000;
    })
  );
}

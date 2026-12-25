import { expect, test } from 'vitest';

import { findDescendants, getText, parse, stringify } from '../../src/index.js';

const SCALE = 10;

test.each<[string, (size: number) => string]>([
  ['many elements', (size) => `<a>${'<b c="d">e</b>\r\n'.repeat(size)}</a>`],
  ['many attributes', (size) => `<a ${Array.from({ length: size }, (_, i) => `b${i}="${i}"`).join(' ')}/>`],
  ['many references', (size) => `<a b="${'&amp;&#10;'.repeat(size)}">${'&lt;c'.repeat(size)}</a>`],
  ['many comments and CDATA sections', (size) => `<a>${'<!-- - --><![CDATA[]]]]>'.repeat(size)}</a>`],
  ['many nodes before the root element', (size) => `${'<!--b-->\n<?c?>'.repeat(size)}<a/>`],
  ['deep nesting repeatedly', (size) => `<a>${('<b>'.repeat(500) + '</b>'.repeat(500)).repeat(size / 500)}</a>`],
  ['long names', (size) => `<${'a'.repeat(size * 10)}/>`],
  ['much whitespace', (size) => `<a${' '.repeat(size * 5)}b${'\t'.repeat(size * 5)}=""></a${'\n'.repeat(size * 5)}>`],
  ['an unclosed tag after many lines', (size) => `<a>${'\r\n'.repeat(size * 5)}<b`],
  ['an unfinished reference', (size) => `<a>&${'b'.repeat(size * 10)}</a>`],
  ['an unfinished numeric reference', (size) => `<a>&#${'1'.repeat(size * 10)}</a>`],
  ['an unfinished XML declaration', (size) => `<?xml${' '.repeat(size * 10)}`],
  ['many unclosed openings', (size) => `<a>${'<!-- <![CDATA[ <?b '.repeat(size)}`],
])('reads and writes %s in linear time', (_, createInput) => {
  const [small, large] = [createInput(20_000), createInput(20_000 * SCALE)];
  readAndWrite(small);
  const smallTime = measure(() => readAndWrite(small));
  const largeTime = measure(() => readAndWrite(large));
  // Quadratic time would multiply the time by SCALE ** 2. The added milliseconds absorb timer and GC noise.
  expect(largeTime).toBeLessThan((smallTime + 2) * SCALE * 4);
});

function readAndWrite(input: string): void {
  let document;
  try {
    document = parse(input);
  } catch {
    // Finding the position of an error must take linear time too.
    return;
  }
  stringify(document);
  findDescendants(document, 'b');
  getText(document);
}

/** The fastest of several runs, which other processes disturb the least. */
function measure(run: () => void): number {
  return Math.min(
    ...Array.from({ length: 5 }, () => {
      const start = performance.now();
      run();
      return performance.now() - start;
    })
  );
}

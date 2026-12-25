import { expect, test } from 'vitest';

import type { XmlElement } from '../../src/index.js';
import { findChild, findChildren, findDescendants, getText, parse, stringify } from '../../src/index.js';

const document = parse(
  '<!--c--><a> <b i="1"><b i="2">x</b><!--y--><![CDATA[<z>]]></b><p:b i="3"/><b i="4"><c/></b></a>'
);

test('findChild follows the first child of each name', () => {
  expect(findChild(document, 'a', 'b', 'b')?.attributes).toEqual({ i: '2' });
  expect(findChild(document, 'a', 'p:b')?.attributes).toEqual({ i: '3' });
  expect(findChild(document, 'a', 'b', 'c')).toBeUndefined();
  expect(findChild(findChild(document, 'x'), 'b')).toBeUndefined();
});

test('findChildren returns only children, and findDescendants every depth', () => {
  expect(readIndices(findChildren(findChild(document, 'a'), 'b'))).toEqual(['1', '4']);
  expect(readIndices(findDescendants(document, 'b'))).toEqual(['1', '2', '4']);
  expect([findChildren(undefined, 'b'), findDescendants(undefined, 'b')]).toEqual([[], []]);
});

test('getText joins texts and CDATA sections at any depth', () => {
  expect(getText(findChild(document, 'a', 'b'))).toBe('x<z>');
  expect(getText(undefined)).toBe('');
});

test('an edited tree can be written', () => {
  const tree = structuredClone(document);
  const root = findChild(tree, 'a');
  if (root) root.children = findChildren(root, 'p:b');
  expect(stringify(tree)).toBe('<!--c--><a><p:b i="3"/></a>');
});

function readIndices(elements: XmlElement[]): unknown[] {
  return elements.map(({ attributes }) => attributes.i);
}

import { XMLParser } from 'fast-xml-parser';
import { expect, test, vi } from 'vitest';

import type { XmlDocument, XmlElement, XmlNode } from '../../src/index.js';
import { parse, stringify, XmlParseError } from '../../src/index.js';
import type { Random } from '../helpers/random.js';
import { createRandom } from '../helpers/random.js';

type VerbatimType = 'cdata' | 'comment' | 'processing-instruction';

const CASE_COUNT = 10_000;
const NAMES = ['a', 'b', 'p:c', '_', '\u00E9', '\u{10000}', '__proto__', 'constructor'];
const TEXT_ALPHABET = ['a', ' ', '\t', '\n', '\r', '<', '>', '&', '"', "'", ']', ']]>', '&lt;', '-', '\u3000', '😀'];
const VERBATIM_ALPHABET = ['a', ' ', '\n', '<', '>', '&amp;', '"', ']', '-', '?', '\uFEFF', 'あ'];

vi.setConfig({ testTimeout: 60_000 });

test('parse reads back the documents that stringify wrote', () => {
  const random = createRandom(1);
  for (let i = 0; i < CASE_COUNT; i++) {
    const document = createDocument(random);
    const xml = stringify(document);
    expect(parse(xml), xml).toEqual(document);
  }
});

test('parse and fast-xml-parser read the same content', () => {
  const parser = new XMLParser({
    attributeNamePrefix: '',
    cdataPropName: '#cdata',
    commentPropName: '#comment',
    htmlEntities: true,
    ignoreAttributes: false,
    parseAttributeValue: false,
    parseTagValue: false,
    preserveOrder: true,
    processEntities: { enabled: true, maxTotalExpansions: Infinity, maxExpandedLength: Infinity },
    trimValues: false,
  });
  const random = createRandom(2);
  for (let i = 0; i < CASE_COUNT; i++) {
    const xml = stringify(createElement(random, 0, ['a', 'b', 'p:c', '_', '\u00E9'], ['cdata', 'comment']));
    expect(parse(xml).children.map(toOracleNode), xml).toEqual(parser.parse(xml));
  }
});

test('parse throws only XmlParseError, and accepts only what it can write back', () => {
  const random = createRandom(3);
  const alphabet = [
    '<a>',
    '</a>',
    '<a',
    '<b/>',
    '/>',
    '>',
    ' ',
    '\r\n',
    'b="1"',
    "c='",
    "'",
    '"',
    '=',
    'x',
    '&',
    '&amp;',
    '&#13;',
    '<!--',
    '-->',
    '--',
    '<![CDATA[',
    ']]>',
    '<?',
    '?>',
    '<?p q?>',
    '<?xml version="1.0"?>',
    '<!DOCTYPE a>',
    '\0',
  ];
  let acceptedCount = 0;
  for (let i = 0; i < CASE_COUNT * 10; i++) {
    const xml = `<a>${random.text(alphabet, 6)}</a>`;
    let document: XmlDocument;
    try {
      document = parse(xml);
    } catch (error) {
      if (!(error instanceof XmlParseError)) throw error;
      expect(error.offset, xml).toBeGreaterThanOrEqual(0);
      expect(error.offset, xml).toBeLessThanOrEqual(xml.length);
      continue;
    }
    acceptedCount++;
    expect(parse(stringify(document)), xml).toEqual(document);
  }
  // Guards against a generator whose inputs are nearly all well-formed or nearly all malformed.
  expect(acceptedCount).toBeGreaterThan(CASE_COUNT);
  expect(acceptedCount).toBeLessThan(CASE_COUNT * 9);
});

function createDocument(random: Random): XmlDocument {
  const createMisc = (): XmlDocument['children'] =>
    mergeTexts(
      Array.from({ length: random.integer(3) }, () =>
        random.pick([
          (): XmlNode => ({ type: 'text', value: random.text([' ', '\t', '\n'], 3) }),
          (): XmlNode => createVerbatimNode(random, ['comment', 'processing-instruction']),
        ])()
      )
    ) as XmlDocument['children'];
  return {
    type: 'document',
    ...(random.integer(2) && {
      declaration: {
        version: '1.0',
        ...(random.integer(2) && { encoding: 'EUC-JP' }),
        ...(random.integer(2) && { standalone: random.pick(['yes', 'no'] as const) }),
      },
    }),
    children: [
      ...createMisc(),
      createElement(random, 0, NAMES, ['cdata', 'comment', 'processing-instruction']),
      ...createMisc(),
    ],
  };
}

function createElement(
  random: Random,
  depth: number,
  names: readonly string[],
  verbatimTypes: readonly VerbatimType[]
): XmlElement {
  const children = Array.from({ length: random.integer(4) }, (): XmlNode => {
    const kind = random.integer(3);
    if (kind === 2) return createVerbatimNode(random, verbatimTypes);
    return kind === 1 && depth < 4
      ? createElement(random, depth + 1, names, verbatimTypes)
      : { type: 'text', value: random.text(TEXT_ALPHABET, 5) };
  });
  return {
    type: 'element',
    name: random.pick(names),
    attributes: Object.fromEntries(
      Array.from({ length: random.integer(3) }, () => [random.pick(names), random.text(TEXT_ALPHABET, 5)])
    ),
    children: mergeTexts(children),
  };
}

function createVerbatimNode(random: Random, types: readonly VerbatimType[]): XmlNode {
  const type = random.pick(types);
  const value = random.text(VERBATIM_ALPHABET, 5);
  if (type === 'cdata') return { type, value: value.replaceAll(']]>', '') };
  if (type === 'comment') return { type, value: value.replaceAll('-', '') };
  return { type, target: random.pick(NAMES), data: value.replaceAll('?>', '').trimStart() };
}

/** Gives texts the only form that `parse` can return: neither empty nor adjacent. */
function mergeTexts(nodes: readonly XmlNode[]): XmlNode[] {
  const merged: XmlNode[] = [];
  for (const node of nodes) {
    const last = merged.at(-1);
    if (node.type !== 'text') merged.push(node);
    else if (last?.type === 'text') last.value += node.value;
    else if (node.value) merged.push({ ...node });
  }
  return merged;
}

function toOracleNode(node: XmlNode): Record<string, unknown> {
  if (node.type === 'text') return { '#text': node.value };
  if (node.type === 'processing-instruction') throw new Error('The oracle reads the data as attributes.');
  if (node.type !== 'element') return { [`#${node.type}`]: [{ '#text': node.value }] };
  return {
    [node.name]: node.children.map(toOracleNode),
    ...(Object.keys(node.attributes).length > 0 && { ':@': node.attributes }),
  };
}

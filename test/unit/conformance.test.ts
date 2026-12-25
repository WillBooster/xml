import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from 'vitest';

import type { XmlDocument, XmlElement, XmlNode } from '../../src/index.js';
import { findDescendants, parse, stringify, XmlParseError } from '../../src/index.js';

interface ConformanceCase {
  id: string;
  isMalformed: boolean;
  text: string;
  canonicalText?: string;
}

const suiteDirPath = path.resolve(import.meta.dirname, '../fixtures/xmlconf');
if (!fs.existsSync(suiteDirPath)) throw new Error('Run `bun run test/ci-setup` to download the W3C test suite.');

const cases = readCases();

test('rejects every document that is not well-formed', () => {
  const malformedCases = cases.filter(({ isMalformed }) => isMalformed);
  expect(malformedCases.length).toBeGreaterThan(900);
  // Guards against a suite whose rejections all come from document type declarations.
  expect(malformedCases.filter(({ text }) => !text.includes('<!DOCTYPE')).length).toBeGreaterThan(200);
  expect(malformedCases.filter(({ text }) => !getRejection(text)).map(({ id }) => id)).toEqual([]);
});

test('reads and writes every other document without a document type declaration', () => {
  let acceptedCount = 0;
  for (const { id, isMalformed, text } of cases) {
    if (isMalformed) continue;
    const rejection = getRejection(text);
    if (rejection) {
      expect(rejection.message, id).toContain('Document type declarations are not supported');
      expect(text.startsWith('<!DOCTYPE', rejection.offset), id).toBe(true);
      continue;
    }
    const document = parse(text);
    expect(parse(stringify(document)), id).toStrictEqual(document);
    acceptedCount++;
  }
  expect(acceptedCount).toBeGreaterThan(50);
});

test('reads the content that the canonical documents of the suite have', () => {
  let comparedCount = 0;
  for (const { canonicalText, id, isMalformed, text } of cases) {
    if (isMalformed || canonicalText === undefined) continue;
    // What remains depends on the declaration only if it defines entities or default attributes.
    const [declaration = ''] = /<!DOCTYPE[^[>]*(?:\[[\s\S]*?\]\s*)?>/.exec(text) ?? [];
    if (/<!ENTITY|<!ATTLIST|<!NOTATION|<\?|<!--|SYSTEM|PUBLIC|%/.test(declaration)) continue;
    expect(canonicalize(parse(text.replace(declaration, ''))), id).toBe(canonicalText);
    comparedCount++;
  }
  expect(comparedCount).toBeGreaterThan(40);
});

function readCases(): ConformanceCase[] {
  const suite = fs.readFileSync(path.join(suiteDirPath, 'xmlconf.xml'), 'utf8');
  return Array.from(suite.matchAll(/<!ENTITY \S+\s+SYSTEM "([^"]+)">/g), ([, filePath = '']) => filePath).flatMap(
    (filePath) => readCatalog(path.join(suiteDirPath, filePath))
  );
}

function readCatalog(catalogPath: string): ConformanceCase[] {
  // Some catalogs are fragments with several root elements.
  const catalog = `<TESTS>${fs.readFileSync(catalogPath, 'utf8').replace(/^<\?xml .*?\?>/, '')}</TESTS>`;
  return findDescendants(parse(catalog), 'TEST').flatMap(({ attributes }) => {
    const { EDITION = '5', ID: id = '', OUTPUT, RECOMMENDATION = 'XML1.0', TYPE, URI = '' } = attributes;
    // Namespaces are not checked, and the names are those of the fifth edition.
    if (!RECOMMENDATION.startsWith('XML1.0') || !EDITION.includes('5')) return [];
    // `error` leaves the behavior to the processor, and these cases are malformed only because of their encodings.
    if (TYPE === 'error' || id === 'hst-lhs-007' || id === 'hst-lhs-008') return [];
    const text = decode(path.join(catalogPath, '..', URI));
    if (text === undefined) return [];
    const canonicalText = OUTPUT === undefined ? undefined : decode(path.join(catalogPath, '..', OUTPUT));
    return [{ id, isMalformed: TYPE === 'not-wf', text, ...(canonicalText !== undefined && { canonicalText }) }];
  });
}

/** Returns `undefined` for the cases about encodings, which are out of scope. */
function decode(filePath: string): string | undefined {
  const data = fs.readFileSync(filePath);
  const encoding =
    data[0] === 0xff
      ? 'utf-16le'
      : data[0] === 0xfe
        ? 'utf-16be'
        : (/^(?:\uFEFF)?<\?xml[^>]*encoding\s*=\s*["']([\w-]+)/.exec(data.toString('latin1'))?.[1] ?? 'utf8');
  try {
    return new TextDecoder(encoding as Bun.Encoding, { fatal: true }).decode(data);
  } catch {
    return undefined;
  }
}

function getRejection(text: string): XmlParseError | undefined {
  try {
    parse(text);
    return undefined;
  } catch (error) {
    if (error instanceof XmlParseError) return error;
    throw error;
  }
}

/** Writes James Clark's canonical XML, the form of the expected outputs. */
function canonicalize(tree: XmlDocument | XmlElement): string {
  return (tree.children as XmlNode[])
    .map((node) => {
      switch (node.type) {
        case 'element': {
          const attributes = Object.entries(node.attributes)
            .toSorted(([name1], [name2]) => (name1 < name2 ? -1 : 1))
            .map(([name, value]) => ` ${name}="${escape(value)}"`);
          return `<${node.name}${attributes.join('')}>${canonicalize(node)}</${node.name}>`;
        }
        case 'processing-instruction': {
          return `<?${node.target} ${node.data}?>`;
        }
        case 'comment': {
          return '';
        }
        default: {
          return tree.type === 'document' ? '' : escape(node.value);
        }
      }
    })
    .join('');
}

function escape(text: string): string {
  const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  return text.replaceAll(/[&<>"\t\n\r]/g, (character) => escapes[character] ?? `&#${character.codePointAt(0)};`);
}

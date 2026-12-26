import { describe, expect, test } from 'vitest';

import type { XmlDocument, XmlNode } from '../../src/index.js';
import { parse, parseWithEntities, XmlParseError } from '../../src/index.js';

test('keeps everything in a document in its order', () => {
  const xml = `<?xml version="1.0" encoding='EUC-JP' standalone = "yes" ?>
<?style a="b" ?><!-- c --><a:r z="1" b='"'> x<b/>&amp;y<![CDATA[<&amp;>]]><!--d--><?p?><b></b >
</a:r>
`;
  expect(parse(xml)).toEqual<XmlDocument>({
    type: 'document',
    declaration: { version: '1.0', encoding: 'EUC-JP', standalone: 'yes' },
    children: [
      { type: 'text', value: '\n' },
      { type: 'processing-instruction', target: 'style', data: 'a="b" ' },
      { type: 'comment', value: ' c ' },
      {
        type: 'element',
        name: 'a:r',
        attributes: { z: '1', b: '"' },
        children: [
          { type: 'text', value: ' x' },
          { type: 'element', name: 'b', attributes: {}, children: [] },
          { type: 'text', value: '&y' },
          { type: 'cdata', value: '<&amp;>' },
          { type: 'comment', value: 'd' },
          { type: 'processing-instruction', target: 'p', data: '' },
          { type: 'element', name: 'b', attributes: {}, children: [] },
          { type: 'text', value: '\n' },
        ],
      },
      { type: 'text', value: '\n' },
    ],
  });
});

test('reads thousands of different short names and values', () => {
  const values = Array.from({ length: 5000 }, (_, i) => i.toString(36));
  const { children } = readRoot(
    `<r>${values.map((value) => `<_${value} b="${value}">${value}</_${value}>`).join('')}</r>`
  );
  expect(children).toEqual(
    values.map((value) => ({ type: 'element', name: `_${value}`, attributes: { b: value }, children: [text(value)] }))
  );
});

test('ignores a byte order mark before an XML declaration', () => {
  expect(parse('\uFEFF<?xml version="1.0"?><a/>').declaration).toEqual({ version: '1.0' });
});

test.each<[string, string, XmlNode[]]>([
  [
    'predefined entities and character references once',
    '&lt;&gt;&amp;&apos;&quot;&#38;lt;&#x1F600;&#0009;',
    [text('<>&\'"&lt;😀\t')],
  ],
  ['every line break as LF', 'a\r\nb\rc\n\r&#13;\n', [text('a\nb\nc\n\n\r\n')]],
  [
    'line breaks in other nodes as LF',
    '<!--\r\n--><![CDATA[\r]]>',
    [
      { type: 'comment', value: '\n' },
      { type: 'cdata', value: '\n' },
    ],
  ],
  ['brackets at the end of a CDATA section', '<![CDATA[]]]]>', [{ type: 'cdata', value: ']]' }]],
  [
    'question marks in a processing instruction',
    '<?a ??>',
    [{ type: 'processing-instruction', target: 'a', data: '?' }],
  ],
])('reads %s', (_, content, expected) => {
  expect(readRoot(`<r>${content}</r>`).children).toEqual(expected);
});

test('turns literal whitespace in attributes into spaces, but not whitespace from references', () => {
  expect(readRoot('<a b=" 1\r\n2\t3\n&#10;&#9;&#13; "/>').attributes).toEqual({ b: ' 1 2 3 \n\t\r ' });
});

test('holds attributes named after members of Object.prototype in a plain object', () => {
  const { attributes } = readRoot('<a __proto__="1" constructor="2"/>');
  expect(Object.entries(attributes)).toEqual([
    ['__proto__', '1'],
    ['constructor', '2'],
  ]);
  expect(Object.getPrototypeOf(attributes)).toBe(Object.prototype);
  expect(() => parse('<a __proto__="1" __proto__="2"/>')).toThrow(XmlParseError);
});

describe('malformed input', () => {
  test.each<[string, string, number, number, number]>([
    ['no root element', '\uFEFF<!---->\n', 9, 2, 1],
    ['two root elements', '<a/><b/>', 4, 1, 5],
    ['text outside the root element', '<a/>\r\nb', 6, 2, 1],
    ['a reference outside the root element', '&#32;<a/>', 0, 1, 1],
    ['a CDATA section outside the root element', '<a/><![CDATA[]]>', 4, 1, 5],
    ['an XML declaration after a line break', '\n<?xml version="1.0"?><a/>', 1, 2, 1],
    ['an XML declaration without a version', '<?xml encoding="a"?><a/>', 6, 1, 7],
    ['an XML declaration in a wrong order', '<?xml version="1.0" standalone="no" encoding="a"?><a/>', 36, 1, 37],
    ['an invalid version', '<?xml version="2.0"?><a/>', 15, 1, 16],
    ['an unclosed element, at its start tag', '<a>\r<b>\r\n<c/>', 4, 2, 1],
    ['a wrong end tag', '\uFEFF<a>b</c>', 5, 1, 5],
    ['a longer end tag', '<a></ab>', 3, 1, 4],
    ['an end tag alone', '</a>', 1, 1, 2],
    ['a name that starts with a digit', '<1/>', 1, 1, 2],
    ['a space before a name', '< a/>', 1, 1, 2],
    ['a missing space between attributes', '<a b="1"c="2"/>', 8, 1, 9],
    ['a duplicate attribute', '<a b="1"\nb="2"/>', 9, 2, 1],
    ['an attribute without a value', '<a b/>', 4, 1, 5],
    ['an attribute without quotes', '<a b=1/>', 5, 1, 6],
    ['an unclosed attribute value', '<a b="/>', 5, 1, 6],
    ['< in an attribute value', '<a b="1<2"/>', 7, 1, 8],
    [']]> in text', '<a>b]]></a>', 4, 1, 5],
    ['& alone', '<a>b & c</a>', 5, 1, 6],
    ['an unfinished reference', '<a b="1&#x41"/>', 7, 1, 8],
    ['an uppercase X in a reference', '<a>&#X41;</a>', 3, 1, 4],
    ['an HTML entity', '<a>b&nbsp;</a>', 4, 1, 5],
    ['a name from Object.prototype as an entity', '<a>&constructor;</a>', 3, 1, 4],
    ['a reference to a forbidden character', '<a>\n&#0;</a>', 4, 2, 1],
    ['a reference to a surrogate', '<a>&#xD800;</a>', 3, 1, 4],
    ['a reference beyond Unicode', `<a>&#${'9'.repeat(400)};</a>`, 3, 1, 4],
    ['a control character', '<a>\u0001</a>', 3, 1, 4],
    ['a lone surrogate', '<a>😀\uD83D</a>', 5, 1, 6],
    ['-- in a comment', '<a><!-- -- --></a>', 8, 1, 9],
    ['a comment that ends with --->', '<a><!-- ---></a>', 8, 1, 9],
    ['an unclosed comment', '<a><!-- </a>', 3, 1, 4],
    ['an unclosed CDATA section', '<a><![CDATA[ ]]</a>', 3, 1, 4],
    ['an unclosed processing instruction', '<a><?b </a>', 3, 1, 4],
    ['a processing instruction named XML', '<a><?XML b?></a>', 3, 1, 4],
    ['a character after a processing instruction target', '<a><?b+?></a>', 6, 1, 7],
    ['a document type declaration', '<!DOCTYPE a [<!ENTITY b "c">]><a>&b;</a>', 0, 1, 1],
    ['a document type declaration in an element', '<a><!DOCTYPE b></a>', 3, 1, 4],
  ])('reports the position of %s', (_, input, offset, line, column) => {
    let error: unknown;
    try {
      parse(input);
    } catch (error_) {
      error = error_;
    }
    expect(error).toBeInstanceOf(XmlParseError);
    expect(error).toMatchObject({ column, line, name: 'XmlParseError', offset });
  });

  test('rejects elements nested more than 1000 levels deep', () => {
    expect(() => parse('<a>'.repeat(1000) + '</a>'.repeat(1000))).not.toThrow();
    expect(() => parse('<a>'.repeat(1001) + '</a>'.repeat(1001))).toThrow(
      expect.objectContaining({ name: 'XmlParseError', offset: 3000 })
    );
    expect(() => parse('<a>'.repeat(1_000_000))).toThrow(XmlParseError);
  });
});

test('names the unsupported construct', () => {
  expect(() => parse('<!DOCTYPE a><a/>')).toThrow('Document type declarations are not supported (line 1, column 1)');
  expect(() => parse('<a>&nbsp;</a>')).toThrow('The entity &nbsp; is not defined (line 1, column 4)');
});

function readRoot(xml: string): Extract<XmlNode, { type: 'element' }> {
  const [root] = parse(xml).children;
  if (root?.type !== 'element') throw new Error('The root element is missing.');
  return root;
}

function text(value: string): XmlNode {
  return { type: 'text', value };
}

test('resolves caller-defined characters only at named references in text and attributes', () => {
  const entities = new Map([
    ['nbsp', '\u00A0'],
    ['star', '🌟'],
    ['amp', '!'],
    ['NotEqualTilde', '≂̸'],
  ]);
  expect(
    parseWithEntities(
      '<a x="&star;">&NotEqualTilde;&amp;nbsp;&nbsp;<![CDATA[&nbsp;]]><!--&nbsp;--><?p &star;?></a>',
      entities
    )
  ).toEqual(parse('<a x="🌟">≂̸&amp;nbsp;&#160;<![CDATA[&nbsp;]]><!--&nbsp;--><?p &star;?></a>'));
  expect(() => parse('<a>&nbsp;</a>')).toThrow(XmlParseError);
  for (const input of ['<a>&other;</a>', '<a>&nbsp</a>', '<!DOCTYPE a><a/>']) {
    expect(() => parseWithEntities(input, entities)).toThrow(XmlParseError);
  }
});

test('a map cannot authorize malformed references or expand to arbitrary strings', () => {
  for (const [name, value] of [
    ['x', ''],
    ['x', 'abc'],
    ['x', 'a\0'],
    ['x', '\0'],
    ['x', '\uD800'],
    ['1', 'a'],
    ['#0', 'x'],
  ] as const) {
    expect(() => parseWithEntities(`<a>&${name};</a>`, new Map([[name, value]]))).toThrow(/line 1, column 4/);
  }
});

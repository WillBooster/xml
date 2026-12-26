import { expect, test } from 'vitest';

import type { XmlDocument, XmlElement, XmlNode } from '../../src/index.js';
import { parse, stringify } from '../../src/index.js';

test.each([
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:a xmlns:p="urn:p" b="1"><c/> d <![CDATA[<]]><!--e--></p:a>\n',
  '<?style a?><a><?b?></a><!---->',
  `<?xml version="1.0"?>
<!-- after the declaration -->

<!-- before the root element, <a> & "b" -->
<a> <!-- after a start tag -->
  <!-- above an element -->
  <b>1</b> <!-- behind an element -->
  <c><!-- alone --></c>
  <d>2<!-- in text -->3</d>
  <!-- before an end tag -->
</a> <!-- behind the root element -->

<!-- at the end -->
`,
])('writes back %s', (xml) => {
  expect(stringify(parse(xml))).toBe(xml);
});

test('keeps adjacent comments and literal references across normalized line breaks', () => {
  const xml =
    '<?xml version="1.0"?><!--a\r\nb--><!---->\r<r>left&amp;<!--&#13;--><!--&amp;-->' +
    '<![CDATA[&amp;\r]]><?p &#10;\r\nx?>right</r><!--end-->';
  const tree = parse(xml);
  expect(stringify(tree)).toBe(xml.replaceAll(/\r\n?/g, '\n'));
  expect(parse(stringify(tree))).toEqual(tree);
});

test('keeps literal and referenced whitespace distinct across large values', () => {
  const source = 'a\r\n&#13;\t&#10;&amp;&#x1F642;'.repeat(4096);
  const comment = '&amp;\r\n'.repeat(4096);
  const root = element('a', { b: 'a \r \n&🙂'.repeat(4096) }, [
    text('a\n\r\t\n&🙂'.repeat(4096)),
    { type: 'comment', value: '&amp;\n'.repeat(4096) },
  ]);
  expect(parse(`<a b="${source}">${source}<!--${comment}--></a>`).children).toEqual([root]);
  expect(parse(stringify(root)).children).toEqual([root]);
});

test('escapes what a reader would change or misread', () => {
  const root = element('a', { b: '\t\n\r"\'<>&' }, [{ type: 'text', value: '\t\n\r"\'<]]>&' }]);
  const xml = stringify(root);
  expect(xml).toBe(`<a b="&#9;&#10;&#13;&quot;'&lt;&gt;&amp;">\t\n&#13;"'&lt;]]&gt;&amp;</a>`);
  expect(parse(xml).children).toEqual([root]);
});

test('omits empty texts and joins adjacent texts', () => {
  expect(stringify(element('a', {}, [text('')]))).toBe('<a/>');
  expect(stringify(element('a', {}, [text('b'), text(''), text('c')]))).toBe('<a>bc</a>');
});

test('writes the XML declaration in the required order', () => {
  const declaration = { standalone: 'no', encoding: 'EUC-JP', version: '1.0' } as const;
  expect(stringify({ type: 'document', declaration, children: [element('a')] })).toBe(
    '<?xml version="1.0" encoding="EUC-JP" standalone="no"?><a/>'
  );
});

test.each<[string, XmlNode]>([
  ['a control character in text', text('\0')],
  ['a lone surrogate in text', text('\uD800')],
  ['a noncharacter in an attribute', element('b', { c: '\uFFFF' })],
  ['an empty element name', element('')],
  ['an element name with a space', element('b c')],
  ['an element name with a line break at the end', element('b\n')],
  ['an attribute name with markup', element('b', { 'c="1" d': '' })],
  ['the end of a CDATA section', { type: 'cdata', value: 'a]]>b' }],
  ['a carriage return in a CDATA section', { type: 'cdata', value: '\r' }],
  ['a control character in a CDATA section', { type: 'cdata', value: '\u0001' }],
  ['-- in a comment', { type: 'comment', value: 'a--b' }],
  ['- at the end of a comment', { type: 'comment', value: 'a-' }],
  ['a carriage return in a comment', { type: 'comment', value: 'a\rb' }],
  ['a control character in a comment', { type: 'comment', value: '\u0001' }],
  ['the end of a processing instruction', { type: 'processing-instruction', target: 'b', data: '?>' }],
  ['whitespace before the data', { type: 'processing-instruction', target: 'b', data: ' c' }],
  ['a processing instruction named xml', { type: 'processing-instruction', target: 'xml', data: '' }],
  ['a processing instruction with an invalid name', { type: 'processing-instruction', target: 'b?', data: '' }],
  ['a missing text', { type: 'text' } as XmlNode],
  ['a missing attribute value', element('b', { c: undefined as unknown as string })],
  ['a missing comment', { type: 'comment' } as XmlNode],
  ['an unknown node', { type: 'unknown' } as unknown as XmlNode],
])('rejects %s', (_, node) => {
  expect(() => stringify(element('a', {}, [node]))).toThrow(TypeError);
});

test.each<[string, Omit<XmlDocument, 'type'>]>([
  ['no root element', { children: [] }],
  ['two root elements', { children: [element('a'), element('b')] }],
  ['text outside the root element', { children: [element('a'), { type: 'text', value: 'b' }] }],
  ['a carriage return outside the root element', { children: [element('a'), { type: 'text', value: '\r' }] }],
  ['an invalid version', { declaration: { version: '2.0' }, children: [element('a')] }],
  ['an invalid encoding', { declaration: { version: '1.0', encoding: '"' }, children: [element('a')] }],
])('rejects a document with %s', (_, document) => {
  expect(() => stringify({ type: 'document', ...document })).toThrow(TypeError);
});

test('rejects elements nested more than 1000 levels deep, including cycles', () => {
  let root = element('a');
  for (let depth = 1; depth < 1000; depth++) root = element('a', {}, [root]);
  expect(() => stringify(root)).not.toThrow();
  expect(() => stringify(element('a', {}, [root]))).toThrow(TypeError);

  const cycle = element('a');
  cycle.children.push(cycle);
  expect(() => stringify(cycle)).toThrow(TypeError);
});

function element(name: string, attributes: Record<string, string> = {}, children: XmlNode[] = []): XmlElement {
  return { type: 'element', name, attributes, children };
}

function text(value: string): XmlNode {
  return { type: 'text', value };
}

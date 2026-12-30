# @willbooster/xml

[![npm version](https://img.shields.io/npm/v/@willbooster/xml.svg)](https://www.npmjs.com/package/@willbooster/xml)
[![license](https://img.shields.io/npm/l/@willbooster/xml.svg)](https://www.npmjs.com/package/@willbooster/xml)
[![Test](https://github.com/WillBooster/xml/actions/workflows/test.yml/badge.svg)](https://github.com/WillBooster/xml/actions/workflows/test.yml)
[![semantic-release](https://img.shields.io/badge/%20%20%F0%9F%93%A6%F0%9F%9A%80-semantic--release-e10079.svg)](https://github.com/semantic-release/semantic-release)
[![wbfy](https://img.shields.io/badge/wbfy-22.16.3-1e90ff.svg)](https://github.com/WillBooster/shared/tree/main/packages/wbfy)

Zero-dependency XML parser and stringifier written in TypeScript. It is synchronous, turns strings into an
order-preserving tree and back, and runs in Node.js, Bun, browsers, and Cloudflare Workers.

[fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) is the established XML library for JavaScript,
and we are grateful to its author, Amit Kumar Gupta, and its contributors. It covers far more than this package does, so
choose it when you need more than the scope below. This package is written from scratch, contains no code from it, and is
tested against it as an oracle and against the
[W3C XML Conformance Test Suite](https://www.w3.org/XML/Test/). We thank the authors of that suite, among them James
Clark, Sun Microsystems, OASIS/NIST, IBM, Fuji Xerox, and the University of Edinburgh. None of them endorses this
package.

## Support Scope

This package maintains only what WillBooster uses:

- Parsing follows [XML 1.0 (Fifth Edition)](https://www.w3.org/TR/xml/) and takes time linear in the input size.
- By default, input that is not well-formed throws an error with its position. The parser never guesses.
- Every `<!DOCTYPE` is an error, so entity expansion attacks and external entities are impossible. Documents that need
  one, although valid XML, are [not supported](#doctype-and-html-entities).
- Elements can be nested up to 1000 levels, so that recursive code can walk the tree. Deeper input is an error.
- There are no runtime dependencies.

Namespaces are not checked or resolved: names keep their prefixes as written, a colon can be anywhere in a name, and
undeclared prefixes are accepted. Character encodings, HTML, XML 1.1, validation, XPath, streaming, and pretty-printing
are out of scope.

## Usage

```sh
npm install @willbooster/xml
```

```ts
import { findChild, findChildren, getText, parse, stringify, XmlParseError } from '@willbooster/xml';

const document = parse('<rss><channel><item id="1"><title>A &amp; B</title></item></channel></rss>');

const items = findChildren(findChild(document, 'rss', 'channel'), 'item');
items.map((item) => [item.attributes.id, getText(findChild(item, 'title'))]);
// [['1', 'A & B']]

for (const item of items) {
  item.attributes.id = '2';
  item.children.push({ type: 'element', name: 'link', attributes: {}, children: [{ type: 'text', value: '<' }] });
}
stringify(document);
// '<rss><channel><item id="2"><title>A &amp; B</title><link>&lt;</link></item></channel></rss>'

try {
  parse('<a>\n<b></a>');
} catch (error) {
  if (error instanceof XmlParseError) console.error(error.line, error.column, error.offset); // 2 4 7
}
```

### The tree

`parse` returns an `XmlDocument`: `{ type: 'document', declaration?, children }`. `declaration` holds the `version`,
`encoding`, and `standalone` of `<?xml ...?>`. `children` and the children of elements are nodes, told apart by `type`:

| `type`                     | Other properties                 | Source              |
| -------------------------- | -------------------------------- | ------------------- |
| `'element'`                | `name`, `attributes`, `children` | `<name a="b">`      |
| `'text'`                   | `value`                          | Text and whitespace |
| `'cdata'`                  | `value`                          | `<![CDATA[value]]>` |
| `'comment'`                | `value`                          | `<!--value-->`      |
| `'processing-instruction'` | `target`, `data`                 | `<?target data?>`   |

- Comments are nodes wherever XML allows them, also before and after the root element. The whitespace and line breaks
  around them are texts, so `stringify` writes every comment back at its place. An XML declaration must precede any
  comments. Inside comments, CDATA sections and processing instructions, `&amp;` stays literal and CRLF and CR become LF.
- Nodes and attributes keep their order. `attributes` is a plain object that owns exactly the attributes. If names come
  from untrusted input, look them up with `Object.hasOwn` and set them with
  `element.attributes = { ...element.attributes, [name]: value }`, since `constructor` and `__proto__` are legal names.
- Every value is a string. References such as `&amp;` and `&#10;` are decoded in texts and attributes.
- As XML requires, line breaks become LF, and tabs and line breaks written as themselves in attributes become spaces.
- A leading byte order mark is ignored.
- Keeping a string of the tree keeps at most a few kilobytes of the input in memory, however large the input is.

### `parse(input)`

Returns the tree, or throws `XmlParseError`. Its `offset` starts from 0, and `line` and `column` from 1.

The ESM and CommonJS builds have separate classes, so `instanceof` recognizes only errors of the build it was imported
from. Catch the error where you call `parse` rather than in a caller that may use the other build.

### `stringify(tree)`

Writes an `XmlDocument`, or an `XmlElement` alone, without adding whitespace. `parse` reads an equal tree from the output,
except that empty texts disappear and adjacent texts become one. It keeps the meaning of the parsed input, not its bytes:
`<a></a>` becomes `<a/>`, for example.

- Tabs and line breaks in attributes, and CR in texts, are written as references, since readers change them otherwise.
- What XML cannot represent throws `TypeError`: control characters, invalid names, `]]>` in a CDATA section, `--` in a
  comment, or a document without exactly one root element, for example.
- The output is a string. Encode it as the declaration says, usually in UTF-8.

### Finding elements

The first argument is a document, an element, or `undefined`, which has no children.

| Function                        | Result                                                                  |
| ------------------------------- | ----------------------------------------------------------------------- |
| `findChild(parent, ...path)`    | The element reached by the first child of each name, or `undefined`     |
| `findChildren(parent, name)`    | The child elements of the name                                          |
| `findDescendants(parent, name)` | The elements of the name at any depth, in document order                |
| `getText(parent)`               | The joined texts and CDATA sections at any depth, with their whitespace |

### DOCTYPE and HTML entities

By default, `parse` rejects both document type declarations and undefined entities such as `&nbsp;`.
For feeds that use a known set of HTML character names, pass an explicit map to `parseWithEntities`:

```ts
import { parseWithEntities } from '@willbooster/xml';

const characters = new Map([
  ['nbsp', '\u00a0'],
  ['copy', '©'],
]);
const document = parseWithEntities('<title>A&nbsp;B</title>', characters);
```

Only text and attributes use the map. CDATA, comments and processing instructions stay literal.
Each referenced name must map to one or two Unicode code points allowed in XML. Values are never parsed again.
Numeric references and the five predefined XML entities keep their meanings. Unknown names, invalid
references, invalid mapped characters and any DOCTYPE still throw `XmlParseError`. Stringifying the
result writes the characters or their XML escapes and loses the custom name.

For a known producer that always sends the same prolog, match that exact prefix, including
any XML declaration and whitespace. This example handles an optional BOM and two specific
prefixes. A different XML declaration, spacing or line ending requires its own prefix.

```ts
const input = feed.startsWith('\uFEFF') ? feed.slice(1) : feed;
const declaration = '<?xml version="1.0"?>\n';
const prefix = input.startsWith(declaration) ? declaration : '';
const doctype = '<!DOCTYPE rss>';
const xml = input.startsWith(doctype, prefix.length) ? prefix + input.slice(prefix.length + doctype.length) : input;
const rss = parseWithEntities(xml, characters);
```

Do this only when the feed does not rely on DTD features such as default attributes.
Reject other declarations or use a parser with DTD support when an internal subset is needed.

## Migration from fast-xml-parser

| fast-xml-parser                          | @willbooster/xml                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `new XMLParser({ preserveOrder: true })` | `parse(xml)`, with `{ type, ... }` nodes instead of name keys                           |
| `parsed.a.b`                             | `findChild(document, 'a', 'b')`                                                         |
| Arrays for repeated elements, `isArray`  | `findChildren(parent, name)`, which is always an array                                  |
| `ignoreAttributes: false`, `@_id`        | `element.attributes.id`                                                                 |
| `trimValues`                             | Always off: use `getText(element).trim()`                                               |
| `parseTagValue`, `parseAttributeValue`   | Always off: use `Number(...)` or a schema                                               |
| `htmlEntities`                           | Numeric references are always decoded, supply named characters with `parseWithEntities` |
| `new XMLBuilder(...).build(tree)`        | `stringify(tree)`                                                                       |

`parse` rejects malformed XML. `parseWithEntities` additionally accepts named references in its map.

## Development

```sh
mise install
bun install --frozen-lockfile
bun run test/ci-setup
bun run verify
bun run test
```

`test/ci-setup` downloads the W3C test suite. The terms of some of its parts forbid redistribution in another form, so it
is neither in this repository nor in the npm package.

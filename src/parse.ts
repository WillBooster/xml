import {
  DECLARATION_PATTERNS,
  describeCharacter,
  FORBIDDEN_CHARACTER,
  MAX_DEPTH,
  NAME_PATTERN,
  RESERVED_TARGET,
} from './syntax.js';
import type {
  XmlCdata,
  XmlComment,
  XmlDeclaration,
  XmlDocument,
  XmlElement,
  XmlProcessingInstruction,
} from './tree.js';

const BYTE_ORDER_MARK = '\uFEFF';
const NAME = new RegExp(NAME_PATTERN, 'uy');
const WHITESPACE = /[\t\n\r ]*/y;
const REFERENCE = new RegExp(`&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|(${NAME_PATTERN}));`, 'uy');
const PREDEFINED_ENTITIES = new Map([
  ['amp', '&'],
  ['apos', "'"],
  ['gt', '>'],
  ['lt', '<'],
  ['quot', '"'],
]);

/** Thrown when the input is not a well-formed XML document, has a document type declaration, or is nested too deeply. */
export class XmlParseError extends Error {
  override readonly name = 'XmlParseError';
  /** 0-based position in the input, in UTF-16 code units. */
  readonly offset: number;
  /** 1-based line in the input. CRLF is one line break. */
  readonly line: number;
  /** 1-based position in the line, in UTF-16 code units. A byte order mark does not count. */
  readonly column: number;

  constructor(message: string, offset: number, line: number, column: number) {
    super(`${message} (line ${line}, column ${column})`);
    this.offset = offset;
    this.line = line;
    this.column = column;
  }
}

/**
 * Parses an XML 1.0 document into a tree that keeps the order of everything in it. A leading byte order mark is ignored.
 * Namespaces are not checked. Elements can be nested up to 1000 levels.
 *
 * @throws {XmlParseError} if the input is not well-formed or has a document type declaration.
 */
export function parse(input: string): XmlDocument {
  return new Parser(input).readDocument();
}

class Parser {
  private readonly input: string;
  private position: number;

  constructor(input: string) {
    this.input = input;
    this.position = input.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
  }

  // code-gauge-allow functionNcss -- One flat dispatch over the markup that can surround the root element is easier to check against the grammar.
  readDocument(): XmlDocument {
    this.assertCharacters();
    const document: XmlDocument = { type: 'document', children: [] };
    if (/^<\?xml[\t\n\r ]/.test(this.input.slice(this.position, this.position + 6))) {
      document.declaration = this.readDeclaration();
    }
    let hasRoot = false;
    while (this.position < this.input.length) {
      const start = this.position;
      if (this.skipWhitespace()) {
        document.children.push({ type: 'text', value: normalizeLineBreaks(this.input.slice(start, this.position)) });
      } else if (this.input[start] !== '<') {
        this.fail('Text is not allowed outside the root element');
      } else if (this.isAt('<!--')) {
        document.children.push(this.readComment());
      } else if (this.isAt('<?')) {
        document.children.push(this.readProcessingInstruction());
      } else if (this.isAt('<!')) {
        this.failAtMarkupDeclaration();
      } else if (hasRoot) {
        this.fail('Only one root element is allowed');
      } else {
        document.children.push(this.readElement(1));
        hasRoot = true;
      }
    }
    if (!hasRoot) this.fail('The root element is missing');
    return document;
  }

  private assertCharacters(): void {
    const index = this.input.search(FORBIDDEN_CHARACTER);
    if (index !== -1) this.fail(`The character ${describeCharacter(this.input, index)} is not allowed in XML`, index);
  }

  private readDeclaration(): XmlDeclaration {
    this.position += '<?xml'.length;
    const values: Partial<Record<keyof XmlDeclaration, string>> = {};
    let hasSeparator = this.skipWhitespace();
    for (const [name, pattern] of Object.entries(DECLARATION_PATTERNS)) {
      if (!hasSeparator || !this.isAt(name)) {
        if (name === 'version') this.fail('The XML declaration must start with a version');
        continue;
      }
      this.position += name.length;
      const start = this.readLiteralStart();
      const value = this.input.slice(start, this.position - 1);
      if (!pattern.test(value)) this.fail(`The ${name} of the XML declaration is invalid`, start);
      values[name as keyof XmlDeclaration] = value;
      hasSeparator = this.skipWhitespace();
    }
    this.expect('?>', 'Expected ?> at the end of the XML declaration');
    return values as XmlDeclaration;
  }

  private readElement(depth: number): XmlElement {
    const start = this.position;
    if (depth > MAX_DEPTH) this.fail(`Elements are nested more than ${MAX_DEPTH} levels deep`);
    const element = this.readStartTag();
    if (this.isAt('/>')) {
      this.position += 2;
      return element;
    }
    this.expect('>', 'Expected an attribute, > or />');

    for (;;) {
      const end = this.input.indexOf('<', this.position);
      if (end === -1) this.fail(`The element ${element.name} is not closed`, start);
      if (end > this.position) element.children.push({ type: 'text', value: this.readText(end) });

      const next = this.input[end + 1];
      if (next === '/') {
        this.readEndTag(element.name);
        return element;
      }
      if (next === '!') element.children.push(this.readCommentOrCdata());
      else if (next === '?') element.children.push(this.readProcessingInstruction());
      else element.children.push(this.readElement(depth + 1));
    }
  }

  private readStartTag(): XmlElement {
    this.position++;
    const name = this.readName('an element name');
    // Frameworks and Workers RPC pass on only plain objects, so the prototype must stay Object.prototype.
    const attributes: Record<string, string> = {};
    while (this.skipWhitespace() && !this.isAt('>') && !this.isAt('/>')) {
      const start = this.position;
      const attributeName = this.readName('an attribute name, > or />');
      if (Object.hasOwn(attributes, attributeName)) this.fail(`The attribute ${attributeName} is duplicated`, start);
      const value = this.readAttributeValue();
      if (attributeName === '__proto__') {
        // Assignment would call the setter inherited from Object.prototype and lose the value.
        Object.defineProperty(attributes, attributeName, {
          configurable: true,
          enumerable: true,
          value,
          writable: true,
        });
      } else {
        attributes[attributeName] = value;
      }
    }
    return { type: 'element', name, attributes, children: [] };
  }

  private readEndTag(name: string): void {
    const start = this.position;
    this.position += 2;
    const actualName = this.readName('an element name');
    if (actualName !== name) this.fail(`Expected </${name}> but found </${actualName}>`, start);
    this.skipWhitespace();
    this.expect('>', 'Expected > at the end of the end tag');
  }

  private readAttributeValue(): string {
    const start = this.readLiteralStart();
    const end = this.position - 1;
    const lessThan = this.input.slice(start, end).indexOf('<');
    if (lessThan !== -1) this.fail('Expected &lt; instead of < in an attribute value', start + lessThan);
    // Whitespace written as itself becomes spaces, unlike whitespace written as character references.
    return this.decode(start, end, (text) => text.replaceAll(/\r\n|[\t\n\r]/g, ' '));
  }

  /** Reads `=` and a quoted literal, moves behind its closing quote, and returns the start of its content. */
  private readLiteralStart(): number {
    this.skipWhitespace();
    this.expect('=', 'Expected =');
    this.skipWhitespace();
    const quote = this.input[this.position];
    if (quote !== '"' && quote !== "'") this.fail('Expected a quoted value');
    const start = this.position + 1;
    this.position = this.findEnd(quote, start, 'The value is not closed') + 1;
    return start;
  }

  private readText(end: number): string {
    const start = this.position;
    const cdataEnd = this.input.slice(start, end).indexOf(']]>');
    if (cdataEnd !== -1) this.fail('Expected ]]&gt; instead of ]]> in text', start + cdataEnd);
    this.position = end;
    return this.decode(start, end, normalizeLineBreaks);
  }

  /** Decodes the references in a part of the input and normalizes the text between them. */
  private decode(start: number, end: number, normalize: (text: string) => string): string {
    const text = this.input.slice(start, end);
    let ampersand = text.indexOf('&');
    if (ampersand === -1) return normalize(text);

    let decoded = '';
    let position = 0;
    while (ampersand !== -1) {
      decoded += normalize(text.slice(position, ampersand));
      REFERENCE.lastIndex = ampersand;
      const match = REFERENCE.exec(text);
      if (!match) this.fail('Expected &amp; instead of & or a complete reference', start + ampersand);
      decoded += this.resolveReference(match, start + ampersand);
      position = REFERENCE.lastIndex;
      ampersand = text.indexOf('&', position);
    }
    return decoded + normalize(text.slice(position));
  }

  private resolveReference([reference, hexadecimal, decimal, name = '']: RegExpExecArray, start: number): string {
    const digits = hexadecimal ?? decimal;
    if (digits === undefined) {
      return PREDEFINED_ENTITIES.get(name) ?? this.fail(`The entity ${reference} is not defined`, start);
    }
    const code = Number.parseInt(digits, hexadecimal === undefined ? 10 : 16);
    const character = code <= 0x10_ff_ff ? String.fromCodePoint(code) : undefined;
    if (character === undefined || FORBIDDEN_CHARACTER.test(character)) {
      this.fail('The character reference is to a character that is not allowed in XML', start);
    }
    return character;
  }

  private readCommentOrCdata(): XmlComment | XmlCdata {
    if (this.isAt('<!--')) return this.readComment();
    if (!this.isAt('<![CDATA[')) this.failAtMarkupDeclaration();
    const start = this.position + '<![CDATA['.length;
    const end = this.findEnd(']]>', start, 'The CDATA section is not closed');
    this.position = end + 3;
    return { type: 'cdata', value: normalizeLineBreaks(this.input.slice(start, end)) };
  }

  private readComment(): XmlComment {
    const start = this.position + '<!--'.length;
    const end = this.findEnd('--', start, 'The comment is not closed');
    this.position = end;
    this.expect('-->', 'A comment cannot contain --');
    return { type: 'comment', value: normalizeLineBreaks(this.input.slice(start, end)) };
  }

  private readProcessingInstruction(): XmlProcessingInstruction {
    const start = this.position;
    this.position += 2;
    const target = this.readName('a processing instruction target');
    if (RESERVED_TARGET.test(target)) {
      this.fail('An XML declaration is allowed only at the start of the document, with a version', start);
    }
    const hasData = this.skipWhitespace();
    const end = this.findEnd('?>', this.position, 'The processing instruction is not closed', start);
    if (!hasData && end !== this.position) this.fail('Expected whitespace or ?> after the target');
    const data = normalizeLineBreaks(this.input.slice(this.position, end));
    this.position = end + 2;
    return { type: 'processing-instruction', target, data };
  }

  private readName(expected: string): string {
    const start = this.position;
    NAME.lastIndex = start;
    if (!NAME.test(this.input)) this.fail(`Expected ${expected}`);
    this.position = NAME.lastIndex;
    return this.input.slice(start, this.position);
  }

  /** Returns whether there was any whitespace. */
  private skipWhitespace(): boolean {
    const start = this.position;
    WHITESPACE.lastIndex = start;
    WHITESPACE.test(this.input);
    this.position = WHITESPACE.lastIndex;
    return this.position > start;
  }

  private isAt(text: string): boolean {
    return this.input.startsWith(text, this.position);
  }

  private expect(text: string, message: string): void {
    if (!this.isAt(text)) this.fail(message);
    this.position += text.length;
  }

  private findEnd(terminator: string, start: number, message: string, errorOffset = this.position): number {
    const end = this.input.indexOf(terminator, start);
    if (end === -1) this.fail(message, errorOffset);
    return end;
  }

  private failAtMarkupDeclaration(): never {
    this.fail(
      this.isAt('<!DOCTYPE') ? 'Document type declarations are not supported' : 'Expected a comment or an element'
    );
  }

  private fail(message: string, offset = this.position): never {
    const lineBreaks = /\r\n?|\n/g;
    let line = 1;
    let lineStart = this.input.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
    while (lineBreaks.test(this.input) && lineBreaks.lastIndex <= offset) {
      line++;
      lineStart = lineBreaks.lastIndex;
    }
    throw new XmlParseError(message, offset, line, offset - lineStart + 1);
  }
}

function normalizeLineBreaks(text: string): string {
  return text.includes('\r') ? text.replaceAll(/\r\n?/g, '\n') : text;
}

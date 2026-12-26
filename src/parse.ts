/* oxlint-disable unicorn/prefer-code-point -- All positions are in UTF-16 code units. */
import { copyPart, copyText } from './copyText.js';
import {
  DECLARATION_PATTERNS,
  describeCharacter,
  findForbiddenCharacter,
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
  XmlNode,
  XmlProcessingInstruction,
} from './tree.js';

const TAB = 9;
const LINE_FEED = 10;
const CARRIAGE_RETURN = 13;
const SPACE = 32;
const NUMBER_SIGN = 35;
const AMPERSAND = 38;
const HYPHEN = 45;
const SLASH = 47;
const DIGIT_NINE = 57;
const LESS_THAN = 60;
const GREATER_THAN = 62;
const LOWERCASE_X = 120;
const LAST_ASCII = 127;
const CODE_POINT_LIMIT = 0x11_00_00;
/** A power of 2, so that the bits of a hash are an index. */
const CACHE_SIZE = 512;
const MAX_SHARED_LENGTH = 64;
const SMALL_INPUT_LENGTH = 4096;
const BYTE_ORDER_MARK = '\uFEFF';
const MAX_PARTS = 1024;
const NAME = new RegExp(NAME_PATTERN, 'uy');
const NAMED_REFERENCE = new RegExp(`^&${NAME_PATTERN};$`, 'u');
const PREDEFINED_ENTITIES = new Map([
  ['&amp;', '&'],
  ['&apos;', "'"],
  ['&gt;', '>'],
  ['&lt;', '<'],
  ['&quot;', '"'],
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
  return read(input);
}

/**
 * Like parse, but also resolves named references from a caller-supplied map of names (without & and ;) to
 * one or two XML code points. Predefined references take precedence. A referenced invalid value throws XmlParseError.
 */
export function parseWithEntities(input: string, entities: ReadonlyMap<string, string>): XmlDocument {
  return read(input, entities);
}

function read(input: string, entities?: ReadonlyMap<string, string>): XmlDocument {
  try {
    return new Parser(input, entities).readDocument();
  } finally {
    // Engines can retain the last successful match's entire input via RegExp.input, even for a short slice.
    if (input.length > SMALL_INPUT_LENGTH) /^$/.test('');
  }
}

class Parser {
  private readonly input: string;
  private position: number;
  /** Short strings by hash. Documents repeat most names and many values, so equal ones share one copy. */
  private readonly cache: (string | undefined)[] = [];

  private readonly entities: ReadonlyMap<string, string> | undefined;

  constructor(input: string, entities?: ReadonlyMap<string, string>) {
    this.entities = entities;
    // A small input can itself be a slice of a large string.
    this.input = input.length > SMALL_INPUT_LENGTH ? input : copyText(input);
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
        document.children.push({
          type: 'text',
          value: this.decode(this.input.slice(start, this.position), start, 'verbatim'),
        });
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
    const index = findForbiddenCharacter(this.input);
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
      const start = this.readLiteral();
      const value = this.copy(start, this.position - 1);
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
    this.position++;
    const name = this.readName('an element name');
    const attributes = this.readAttributes();
    if (this.isAt('/>')) {
      this.position += 2;
      return { type: 'element', name, attributes, children: [] };
    }
    this.expect('>', 'Expected an attribute, > or />');

    const children: XmlNode[] = [];
    for (;;) {
      const end = this.input.indexOf('<', this.position);
      if (end === -1) this.fail(`The element ${name} is not closed`, start);
      if (end > this.position) children.push({ type: 'text', value: this.readText(end) });

      const next = this.input[end + 1];
      if (next === '/') {
        this.readEndTag(name);
        // The copy leaves out the spare capacity that `push` reserves.
        return { type: 'element', name, attributes, children: [...children] };
      }
      if (next === '!') children.push(this.readCommentOrCdata());
      else if (next === '?') children.push(this.readProcessingInstruction());
      else children.push(this.readElement(depth + 1));
    }
  }

  private readAttributes(): Record<string, string> {
    // Frameworks and Workers RPC pass on only plain objects, so the prototype must stay Object.prototype.
    const attributes: Record<string, string> = {};
    while (this.skipWhitespace()) {
      const code = this.input.charCodeAt(this.position);
      if (code === GREATER_THAN || code === SLASH) break;
      const start = this.position;
      const name = this.readName('an attribute name, > or />');
      if (Object.hasOwn(attributes, name)) this.fail(`The attribute ${name} is duplicated`, start);
      const value = this.readAttributeValue();
      if (name === '__proto__') {
        // Assignment would call the setter inherited from Object.prototype and lose the value.
        Object.defineProperty(attributes, name, { configurable: true, enumerable: true, value, writable: true });
      } else {
        attributes[name] = value;
      }
    }
    return attributes;
  }

  private readEndTag(name: string): void {
    const start = this.position;
    this.position += 2;
    const end = this.position + name.length;
    if (this.input.charCodeAt(end) === GREATER_THAN && this.isAt(name)) {
      this.position = end + 1;
      return;
    }
    const actualName = this.readName('an element name');
    if (actualName !== name) this.fail(`Expected </${name}> but found </${actualName}>`, start);
    this.skipWhitespace();
    this.expect('>', 'Expected > at the end of the end tag');
  }

  private readAttributeValue(): string {
    const start = this.readLiteral();
    const end = this.position - 1;
    const value = this.shareVerbatim(start, end, SPACE);
    if (value !== undefined) return value;

    const text = this.input.slice(start, end);
    const lessThan = text.indexOf('<');
    if (lessThan !== -1) this.fail('Expected &lt; instead of < in an attribute value', start + lessThan);
    // Whitespace written as itself becomes spaces, unlike whitespace written as character references.
    return this.decode(text, start, 'attribute');
  }

  /** Reads `=` and a quoted literal, moves behind its closing quote, and returns the start of its content. */
  private readLiteral(): number {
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
    this.position = end;
    const value = this.shareVerbatim(start, end, TAB);
    if (value !== undefined) return value;

    const text = this.input.slice(start, end);
    const cdataEnd = text.indexOf(']]>');
    if (cdataEnd !== -1) this.fail('Expected ]]&gt; instead of ]]> in text', start + cdataEnd);
    return this.decode(text, start, 'text');
  }

  /** Returns a part of the input if it is short and has nothing to decode, to normalize, or to reject. */
  private shareVerbatim(start: number, end: number, minimumCode: number): string | undefined {
    if (end - start > MAX_SHARED_LENGTH) return undefined;
    let hash = 0;
    for (let position = start; position < end; position++) {
      const code = this.input.charCodeAt(position);
      if (
        code < minimumCode ||
        code === CARRIAGE_RETURN ||
        code === AMPERSAND ||
        code === LESS_THAN ||
        code === GREATER_THAN
      ) {
        return undefined;
      }
      hash = updateHash(hash, code);
    }
    return this.share(start, end, hash);
  }

  /** Returns a part of the input, as the same string as before if it is short and was returned lately. */
  private share(start: number, end: number, hash: number): string {
    const length = end - start;
    if (length > MAX_SHARED_LENGTH) return this.copy(start, end);
    const index = (hash ^ (hash >>> 15)) & (CACHE_SIZE - 1);
    const cached = this.cache[index];
    if (cached?.length === length && this.input.startsWith(cached, start)) return cached;
    return (this.cache[index] = this.copy(start, end));
  }

  private decode(text: string, start: number, kind: 'text' | 'attribute' | 'verbatim'): string {
    const normalize = kind === 'attribute' ? attributeNormalizer(text) : normalizeLineBreaks;
    let index = kind === 'verbatim' ? -1 : text.indexOf('&');
    if (index === -1) {
      const literal = normalize(text);
      if (literal === text) return this.copy(start, start + text.length);
      return this.input.length > SMALL_INPUT_LENGTH ? copyText(literal) : literal;
    }

    const parts: string[] = [];
    let batches = '';
    let position = 0;
    do {
      // Flush before a replacement so the final join never returns a lone slice of the input.
      if (parts.length >= MAX_PARTS) {
        batches += parts.join('');
        parts.length = 0;
      }
      if (position < index) parts.push(normalize(text.slice(position, index)));
      position = text.indexOf(';', index) + 1;
      parts.push(this.resolveReference(text, index, position, start + index));
      index = text.indexOf('&', position);
    } while (index !== -1);
    if (position < text.length) parts.push(normalize(text.slice(position)));
    return batches + parts.join('');
  }

  private resolveReference(text: string, index: number, end: number, offset: number): string {
    if (text.charCodeAt(index + 1) !== NUMBER_SIGN) {
      return this.resolveNamedReference(text.slice(index, end), offset);
    }
    const isHexadecimal = text.charCodeAt(index + 2) === LOWERCASE_X;
    const radix = isHexadecimal ? 16 : 10;
    const firstDigit = index + (isHexadecimal ? 3 : 2);
    if (firstDigit >= end - 1) this.failAtReference(text.slice(index, end), offset);
    let code = 0;
    for (let i = firstDigit; i < end - 1; i++) {
      const digit = digitOf(text.charCodeAt(i));
      if (digit >= radix) this.failAtReference(text.slice(index, end), offset);
      code = Math.min(code * radix + digit, CODE_POINT_LIMIT);
    }
    const character = code < CODE_POINT_LIMIT ? String.fromCodePoint(code) : undefined;
    if (character === undefined || findForbiddenCharacter(character) !== -1) {
      this.fail('The character reference is to a character that is not allowed in XML', offset);
    }
    return character;
  }

  private resolveNamedReference(reference: string, offset: number): string {
    const predefined = PREDEFINED_ENTITIES.get(reference);
    if (predefined !== undefined) return predefined;
    if (!this.entities || !NAMED_REFERENCE.test(reference)) this.failAtReference(reference, offset);
    const value = this.entities.get(reference.slice(1, -1));
    if (value === undefined) this.failAtReference(reference, offset);
    if (typeof value !== 'string' || !/^.{1,2}$/su.test(value) || findForbiddenCharacter(value) !== -1) {
      this.fail(`The entity ${reference} must map to one or two XML characters`, offset);
    }
    return value;
  }

  private failAtReference(reference: string, start: number): never {
    this.fail(
      NAMED_REFERENCE.test(reference)
        ? `The entity ${reference} is not defined`
        : 'Expected &amp; instead of & or a complete reference',
      start
    );
  }

  private readCommentOrCdata(): XmlComment | XmlCdata {
    if (this.isAt('<!--')) return this.readComment();
    if (!this.isAt('<![CDATA[')) this.failAtMarkupDeclaration();
    const start = this.position + '<![CDATA['.length;
    const end = this.findEnd(']]>', start, 'The CDATA section is not closed');
    this.position = end + 3;
    return { type: 'cdata', value: this.decode(this.input.slice(start, end), start, 'verbatim') };
  }

  private readComment(): XmlComment {
    const start = this.position + '<!--'.length;
    const end = this.findEnd('--', start, 'The comment is not closed');
    this.position = end;
    this.expect('-->', 'A comment cannot contain --');
    return { type: 'comment', value: this.decode(this.input.slice(start, end), start, 'verbatim') };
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
    const data = this.decode(this.input.slice(this.position, end), this.position, 'verbatim');
    this.position = end + 2;
    return { type: 'processing-instruction', target, data };
  }

  private readName(expected: string): string {
    const { input } = this;
    const start = this.position;
    let end = start;
    let hash = 0;
    let code = input.charCodeAt(end);
    // The pattern alone would do, but it takes much longer than this loop for names in ASCII.
    if (isAsciiNameStart(code)) {
      do {
        hash = updateHash(hash, code);
        code = input.charCodeAt(++end);
      } while (isAsciiNameStart(code) || (code >= HYPHEN && code <= DIGIT_NINE && code !== SLASH));
    }
    if (end === start || code > LAST_ASCII) {
      NAME.lastIndex = start;
      if (!NAME.test(input)) this.fail(`Expected ${expected}`);
      const hashEnd = Math.min(NAME.lastIndex, start + MAX_SHARED_LENGTH);
      for (; end < hashEnd; end++) hash = updateHash(hash, input.charCodeAt(end));
      end = NAME.lastIndex;
    }
    this.position = end;
    return this.share(start, end, hash);
  }

  /** Returns a part of the input that does not keep a large input in memory. */
  private copy(start: number, end: number): string {
    return this.input.length > SMALL_INPUT_LENGTH ? copyPart(this.input, start, end) : this.input.slice(start, end);
  }

  /** Returns whether there was any whitespace. */
  private skipWhitespace(): boolean {
    const start = this.position;
    while (isWhitespace(this.input.charCodeAt(this.position))) this.position++;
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

function attributeNormalizer(text: string): (part: string) => string {
  return /[\t\n\r]/.test(text) ? normalizeAttribute : (part) => part;
}

function normalizeAttribute(text: string): string {
  return text.replaceAll(/\r\n|[\t\n\r]/g, ' ');
}

function normalizeLineBreaks(text: string): string {
  return text.includes('\r') ? text.replaceAll(/\r\n?/g, '\n') : text;
}

function isWhitespace(code: number): boolean {
  return code === SPACE || code === LINE_FEED || code === CARRIAGE_RETURN || code === TAB;
}

function isAsciiNameStart(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || code === 58 || code === 95; // a-z, A-Z, :, _
}

/** Returns the value of a hexadecimal digit, or `Infinity` for another character. */
function digitOf(code: number): number {
  if (code >= 48 && code <= 57) return code - 48; // 0-9
  if (code >= 97 && code <= 102) return code - 87; // a-f
  if (code >= 65 && code <= 70) return code - 55; // A-F
  return Number.POSITIVE_INFINITY;
}

function updateHash(hash: number, code: number): number {
  return Math.imul(hash, 31) + code;
}

import { copyText } from './copyText.js';
import {
  DECLARATION_PATTERNS,
  describeCharacter,
  findForbiddenCharacter,
  MAX_DEPTH,
  NAME_PATTERN,
  RESERVED_TARGET,
  SUSPICIOUS_CHARACTERS,
} from './syntax.js';
import type { XmlDeclaration, XmlDocument, XmlElement, XmlNode } from './tree.js';

const WHOLE_NAME = new RegExp(`^${NAME_PATTERN}$`, 'u');
const SPECIAL_IN_TEXT = /[&<>\r]/g;
// A reader turns line breaks and tabs into spaces unless they are references.
const SPECIAL_IN_ATTRIBUTE = /[&<>"\t\n\r]/g;
const UNSAFE_IN_TEXT = new RegExp(`[&<>\\r${SUSPICIOUS_CHARACTERS}]`);
const UNSAFE_IN_ATTRIBUTE = new RegExp(`[&<>"\\t\\n\\r${SUSPICIOUS_CHARACTERS}]`);
const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;',
};

/**
 * Writes a document, or an element alone, such that `parse` reads an equal tree. Two differences are unavoidable: empty
 * texts disappear, and adjacent texts become one.
 *
 * @throws {TypeError} if XML cannot represent the tree, or if elements are nested more than 1000 levels deep.
 */
export function stringify(tree: XmlDocument | XmlElement): string {
  return new Writer().writeTree(tree);
}

const MAX_BATCH_LENGTH = 4096;
const MAX_REMEMBERED_NAMES = 512;

class Writer {
  private output = '';
  private batch = '';
  private readonly validNames = new Set<string>();

  writeTree(tree: XmlDocument | XmlElement): string {
    if (tree.type === 'element') {
      this.writeNode(tree, 1);
      return this.flush();
    }

    const rootCount = tree.children.filter(({ type }) => type === 'element').length;
    if (rootCount !== 1) throw new TypeError(`A document must have one root element, but there are ${rootCount}.`);
    if (tree.declaration) this.write(writeDeclaration(tree.declaration));
    for (const node of tree.children as XmlNode[]) {
      if (node.type === 'cdata' || (node.type === 'text' && /[^\t\n ]/.test(node.value))) {
        throw new TypeError('Only whitespace, comments, and processing instructions can surround the root element.');
      }
      this.writeNode(node, 1);
    }
    return this.flush();
  }

  private write(piece: string): void {
    if (piece.length > MAX_BATCH_LENGTH) {
      // Without a copy, the output shares a large value, such as an embedded image, with the tree.
      this.flush();
      this.output += piece;
    } else {
      this.batch += piece;
      if (this.batch.length > MAX_BATCH_LENGTH) this.flush();
    }
  }

  private flush(): string {
    this.output += copyText(this.batch);
    this.batch = '';
    return this.output;
  }

  private writeNode(node: XmlNode, depth: number): void {
    switch (node.type) {
      case 'element': {
        this.writeElement(node, depth);
        break;
      }
      case 'text': {
        this.write(escape(node.value, UNSAFE_IN_TEXT, SPECIAL_IN_TEXT));
        break;
      }
      case 'cdata': {
        this.write('<![CDATA[');
        this.write(assertVerbatim(node.value, /\]\]>/, 'a CDATA section'));
        this.write(']]>');
        break;
      }
      case 'comment': {
        this.write('<!--');
        this.write(assertVerbatim(node.value, /--|-$/, 'a comment'));
        this.write('-->');
        break;
      }
      case 'processing-instruction': {
        this.assertName(node.target);
        if (RESERVED_TARGET.test(node.target)) {
          throw new TypeError('The processing instruction target "xml" is reserved. Set `declaration` instead.');
        }
        const data = assertVerbatim(node.data, /^[\t\n ]|\?>/, 'a processing instruction');
        this.write(`<?${node.target}${data && ' '}`);
        this.write(data);
        this.write('?>');
        break;
      }
      default: {
        throw new TypeError(`Unknown node type: ${JSON.stringify((node as { type?: unknown }).type)}`);
      }
    }
  }

  private writeElement({ attributes, children, name }: XmlElement, depth: number): void {
    if (depth > MAX_DEPTH) throw new TypeError(`Elements are nested more than ${MAX_DEPTH} levels deep.`);
    this.assertName(name);
    this.write(`<${name}`);
    for (const attributeName of Object.keys(attributes)) {
      this.assertName(attributeName);
      this.write(` ${attributeName}="`);
      this.write(escape(attributes[attributeName] as string, UNSAFE_IN_ATTRIBUTE, SPECIAL_IN_ATTRIBUTE));
      this.write('"');
    }

    let isOpen = false;
    for (const child of children) {
      if (child.type === 'text' && child.value === '') continue;
      if (!isOpen) this.write('>');
      isOpen = true;
      this.writeNode(child, depth + 1);
    }
    this.write(isOpen ? `</${name}>` : '/>');
  }

  private assertName(name: string): void {
    if (this.validNames.has(name)) return;
    assertString(name);
    if (!WHOLE_NAME.test(name)) throw new TypeError(`${JSON.stringify(name)} is not an XML name.`);
    if (this.validNames.size < MAX_REMEMBERED_NAMES) this.validNames.add(name);
  }
}

function writeDeclaration(declaration: XmlDeclaration): string {
  let output = '<?xml';
  for (const [name, pattern] of Object.entries(DECLARATION_PATTERNS)) {
    const value = declaration[name as keyof XmlDeclaration];
    if (value === undefined && name !== 'version') continue;
    if (value === undefined || !pattern.test(value)) {
      throw new TypeError(`The ${name} of the XML declaration is invalid: ${JSON.stringify(value)}`);
    }
    output += ` ${name}="${value}"`;
  }
  return `${output}?>`;
}

function escape(text: string, unsafe: RegExp, special: RegExp): string {
  assertString(text);
  const index = text.search(unsafe);
  if (index === -1) return text;
  const rest = text.slice(index);
  assertCharacters(rest);
  if (rest.search(special) === -1) return text;
  let output = text.slice(0, index);
  for (let start = 0; start < rest.length; start += MAX_BATCH_LENGTH) {
    output += rest.slice(start, start + MAX_BATCH_LENGTH).replaceAll(special, escapeCharacter);
  }
  return output;
}

function escapeCharacter(character: string): string {
  return ESCAPES[character] as string;
}

/** Nothing can be escaped in such a place, so what cannot be written as it is cannot be written at all. */
function assertVerbatim(text: string, forbidden: RegExp, place: string): string {
  assertString(text);
  assertCharacters(text);
  const match = /\r/.exec(text) ?? forbidden.exec(text);
  if (match) throw new TypeError(`XML cannot represent ${JSON.stringify(match[0])} at this position of ${place}.`);
  return text;
}

function assertCharacters(text: string): void {
  const index = findForbiddenCharacter(text);
  if (index !== -1) throw new TypeError(`The character ${describeCharacter(text, index)} is not allowed in XML.`);
}

/** Patterns and joins would take a missing value for the text `undefined`, and types let `attributes` hold one. */
function assertString(value: string): void {
  if (typeof value !== 'string') throw new TypeError(`Expected a string but found ${String(value)}.`);
}

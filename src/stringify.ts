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
  return new Writer().write(tree);
}

const MAX_PIECES = 1024;
const MAX_PIECE_LENGTH = 4096;

class Writer {
  private output = '';
  /** Joined in batches, since a string built from many small additions takes many times the memory of its characters. */
  private pieces: string[] = [];
  private readonly validNames = new Set<string>();

  write(tree: XmlDocument | XmlElement): string {
    if (tree.type === 'element') {
      this.writeNode(tree, 1);
      return this.flush();
    }

    const rootCount = tree.children.filter(({ type }) => type === 'element').length;
    if (rootCount !== 1) throw new TypeError(`A document must have one root element, but there are ${rootCount}.`);
    if (tree.declaration) this.pieces.push(writeDeclaration(tree.declaration));
    for (const node of tree.children as XmlNode[]) {
      if (node.type === 'cdata' || (node.type === 'text' && /[^\t\n ]/.test(node.value))) {
        throw new TypeError('Only whitespace, comments, and processing instructions can surround the root element.');
      }
      this.writeNode(node, 1);
    }
    return this.flush();
  }

  private writeValue(value: string): void {
    if (value.length > MAX_PIECE_LENGTH) {
      // Unlike a join, this lets the output share a large value, such as an embedded image, with the tree.
      this.flush();
      this.output += value;
    } else {
      this.pieces.push(value);
    }
  }

  private flush(): string {
    this.output += this.pieces.join('');
    this.pieces = [];
    return this.output;
  }

  private writeNode(node: XmlNode, depth: number): void {
    if (this.pieces.length > MAX_PIECES) this.flush();
    switch (node.type) {
      case 'element': {
        this.writeElement(node, depth);
        break;
      }
      case 'text': {
        this.writeValue(escape(node.value, UNSAFE_IN_TEXT, SPECIAL_IN_TEXT));
        break;
      }
      case 'cdata': {
        this.pieces.push(`<![CDATA[${assertVerbatim(node.value, /\]\]>/, 'a CDATA section')}]]>`);
        break;
      }
      case 'comment': {
        this.pieces.push(`<!--${assertVerbatim(node.value, /--|-$/, 'a comment')}-->`);
        break;
      }
      case 'processing-instruction': {
        this.assertName(node.target);
        if (RESERVED_TARGET.test(node.target)) {
          throw new TypeError('The processing instruction target "xml" is reserved. Set `declaration` instead.');
        }
        const data = assertVerbatim(node.data, /^[\t\n ]|\?>/, 'a processing instruction');
        this.pieces.push(`<?${node.target}${data && ' '}${data}?>`);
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
    this.pieces.push('<', name);
    for (const attributeName of Object.keys(attributes)) {
      this.assertName(attributeName);
      this.pieces.push(' ', attributeName, '="');
      this.writeValue(escape(attributes[attributeName] as string, UNSAFE_IN_ATTRIBUTE, SPECIAL_IN_ATTRIBUTE));
      this.pieces.push('"');
    }

    if (children.every((child) => child.type === 'text' && child.value === '')) {
      this.pieces.push('/>');
      return;
    }
    this.pieces.push('>');
    for (const child of children) this.writeNode(child, depth + 1);
    this.pieces.push('</', name, '>');
  }

  private assertName(name: string): void {
    if (this.validNames.has(name)) return;
    assertString(name);
    if (!WHOLE_NAME.test(name)) throw new TypeError(`${JSON.stringify(name)} is not an XML name.`);
    this.validNames.add(name);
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
  if (!unsafe.test(text)) return text;
  assertCharacters(text);
  return text.replaceAll(special, (character) => ESCAPES[character] as string);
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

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

class Writer {
  private output = '';
  private readonly validNames = new Set<string>();

  write(tree: XmlDocument | XmlElement): string {
    if (tree.type === 'element') {
      this.writeNode(tree, 1);
      return this.output;
    }

    const rootCount = tree.children.filter(({ type }) => type === 'element').length;
    if (rootCount !== 1) throw new TypeError(`A document must have one root element, but there are ${rootCount}.`);
    if (tree.declaration) this.output = writeDeclaration(tree.declaration);
    for (const node of tree.children as XmlNode[]) {
      if (node.type === 'cdata' || (node.type === 'text' && /[^\t\n ]/.test(node.value))) {
        throw new TypeError('Only whitespace, comments, and processing instructions can surround the root element.');
      }
      this.writeNode(node, 1);
    }
    return this.output;
  }

  private writeNode(node: XmlNode, depth: number): void {
    switch (node.type) {
      case 'element': {
        this.writeElement(node, depth);
        break;
      }
      case 'text': {
        this.output += UNSAFE_IN_TEXT.test(node.value) ? escape(node.value, SPECIAL_IN_TEXT) : node.value;
        break;
      }
      case 'cdata': {
        this.output += `<![CDATA[${assertVerbatim(node.value, /\]\]>/, 'a CDATA section')}]]>`;
        break;
      }
      case 'comment': {
        this.output += `<!--${assertVerbatim(node.value, /--|-$/, 'a comment')}-->`;
        break;
      }
      case 'processing-instruction': {
        this.assertName(node.target);
        if (RESERVED_TARGET.test(node.target)) {
          throw new TypeError('The processing instruction target "xml" is reserved. Set `declaration` instead.');
        }
        const data = assertVerbatim(node.data, /^[\t\n ]|\?>/, 'a processing instruction');
        this.output += `<?${node.target}${data && ' '}${data}?>`;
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
    this.output += `<${name}`;
    for (const attributeName of Object.keys(attributes)) {
      this.assertName(attributeName);
      const value = attributes[attributeName] as string;
      this.output += ` ${attributeName}="${UNSAFE_IN_ATTRIBUTE.test(value) ? escape(value, SPECIAL_IN_ATTRIBUTE) : value}"`;
    }

    if (children.every((child) => child.type === 'text' && child.value === '')) {
      this.output += '/>';
      return;
    }
    this.output += '>';
    for (const child of children) this.writeNode(child, depth + 1);
    this.output += `</${name}>`;
  }

  private assertName(name: string): void {
    if (this.validNames.has(name)) return;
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

function escape(text: string, special: RegExp): string {
  assertCharacters(text);
  return text.replaceAll(special, (character) => ESCAPES[character] as string);
}

/** Nothing can be escaped in such a place, so what cannot be written as it is cannot be written at all. */
function assertVerbatim(text: string, forbidden: RegExp, place: string): string {
  assertCharacters(text);
  const match = /\r/.exec(text) ?? forbidden.exec(text);
  if (match) throw new TypeError(`XML cannot represent ${JSON.stringify(match[0])} at this position of ${place}.`);
  return text;
}

function assertCharacters(text: string): void {
  const index = findForbiddenCharacter(text);
  if (index !== -1) throw new TypeError(`The character ${describeCharacter(text, index)} is not allowed in XML.`);
}

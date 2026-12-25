import {
  DECLARATION_PATTERNS,
  describeCharacter,
  FORBIDDEN_CHARACTER,
  MAX_DEPTH,
  NAME_PATTERN,
  RESERVED_TARGET,
} from './syntax.js';
import type { XmlDeclaration, XmlDocument, XmlElement, XmlNode } from './tree.js';

const WHOLE_NAME = new RegExp(`^${NAME_PATTERN}$`, 'u');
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
  if (tree.type === 'element') return writeNode(tree, 1);

  const rootCount = tree.children.filter(({ type }) => type === 'element').length;
  if (rootCount !== 1) throw new TypeError(`A document must have one root element, but there are ${rootCount}.`);
  let output = tree.declaration ? writeDeclaration(tree.declaration) : '';
  for (const node of tree.children as XmlNode[]) {
    if (node.type === 'cdata' || (node.type === 'text' && /[^\t\n ]/.test(node.value))) {
      throw new TypeError('Only whitespace, comments, and processing instructions can surround the root element.');
    }
    output += writeNode(node, 1);
  }
  return output;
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

function writeNode(node: XmlNode, depth: number): string {
  switch (node.type) {
    case 'element': {
      return writeElement(node, depth);
    }
    case 'text': {
      return escape(node.value, /[&<>\r]/g);
    }
    case 'cdata': {
      return `<![CDATA[${assertVerbatim(node.value, /\]\]>/, 'a CDATA section')}]]>`;
    }
    case 'comment': {
      return `<!--${assertVerbatim(node.value, /--|-$/, 'a comment')}-->`;
    }
    case 'processing-instruction': {
      assertName(node.target);
      if (RESERVED_TARGET.test(node.target)) {
        throw new TypeError('The processing instruction target "xml" is reserved. Set `declaration` instead.');
      }
      const data = assertVerbatim(node.data, /^[\t\n ]|\?>/, 'a processing instruction');
      return `<?${node.target}${data && ' '}${data}?>`;
    }
    default: {
      throw new TypeError(`Unknown node type: ${JSON.stringify((node as { type?: unknown }).type)}`);
    }
  }
}

function writeElement({ attributes, children, name }: XmlElement, depth: number): string {
  if (depth > MAX_DEPTH) throw new TypeError(`Elements are nested more than ${MAX_DEPTH} levels deep.`);
  assertName(name);
  let output = `<${name}`;
  for (const [attributeName, value] of Object.entries(attributes)) {
    assertName(attributeName);
    // A reader turns line breaks and tabs into spaces unless they are references.
    output += ` ${attributeName}="${escape(value, /[&<>"\t\n\r]/g)}"`;
  }

  let content = '';
  for (const child of children) content += writeNode(child, depth + 1);
  return content ? `${output}>${content}</${name}>` : `${output}/>`;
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
  const index = text.search(FORBIDDEN_CHARACTER);
  if (index !== -1) throw new TypeError(`The character ${describeCharacter(text, index)} is not allowed in XML.`);
}

function assertName(name: string): void {
  if (!WHOLE_NAME.test(name)) throw new TypeError(`${JSON.stringify(name)} is not an XML name.`);
}

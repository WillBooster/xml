import type { XmlDocument, XmlElement, XmlNode } from './tree.js';

/** `undefined` is accepted so that the result of {@link findChild} can be passed on. It has no children. */
type Parent = XmlDocument | XmlElement | undefined;

/** Follows the first child element of each name, one level per name, and returns the last one if all exist. */
export function findChild(parent: Parent, ...path: [name: string, ...names: string[]]): XmlElement | undefined {
  let current = parent;
  for (const name of path) {
    current = childrenOf(current).find((child): child is XmlElement => isElementOf(child, name));
  }
  return current as XmlElement | undefined;
}

/** Returns the child elements of the name. */
export function findChildren(parent: Parent, name: string): XmlElement[] {
  return childrenOf(parent).filter((child): child is XmlElement => isElementOf(child, name));
}

/** Returns the elements of the name at any depth below the parent, in document order. */
export function findDescendants(parent: Parent, name: string): XmlElement[] {
  const found: XmlElement[] = [];
  collect(parent);
  return found;

  function collect(ancestor: Parent): void {
    for (const child of childrenOf(ancestor)) {
      if (child.type !== 'element') continue;
      if (child.name === name) found.push(child);
      collect(child);
    }
  }
}

/** Joins the texts and CDATA sections at any depth below the parent. */
export function getText(parent: Parent): string {
  let text = '';
  for (const child of childrenOf(parent)) {
    if (child.type === 'text' || child.type === 'cdata') text += child.value;
    else if (child.type === 'element') text += getText(child);
  }
  return text;
}

function childrenOf(parent: Parent): readonly XmlNode[] {
  return parent?.children ?? [];
}

function isElementOf(node: XmlNode, name: string): boolean {
  return node.type === 'element' && node.name === name;
}

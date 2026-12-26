export { XmlParseError, parse, parseWithEntities } from './parse.js';
export { stringify } from './stringify.js';
export { findChild, findChildren, findDescendants, getText } from './traverse.js';
export type {
  XmlCdata,
  XmlComment,
  XmlDeclaration,
  XmlDocument,
  XmlElement,
  XmlNode,
  XmlProcessingInstruction,
  XmlText,
} from './tree.js';

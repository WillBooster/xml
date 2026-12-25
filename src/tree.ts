export interface XmlDocument {
  type: 'document';
  /** The `<?xml ...?>` at the start, if there is one. */
  declaration?: XmlDeclaration;
  /** Exactly one element, with any number of comments, processing instructions, and whitespace-only texts around it. */
  children: Exclude<XmlNode, XmlCdata>[];
}

export interface XmlDeclaration {
  /** Usually `1.0`. */
  version: string;
  /** The encoding as written. It has no effect, since the input and the output are strings. */
  encoding?: string;
  standalone?: 'yes' | 'no';
}

/** A node in an element. */
export type XmlNode = XmlElement | XmlText | XmlCdata | XmlComment | XmlProcessingInstruction;

export interface XmlElement {
  type: 'element';
  /** The name as written, including a namespace prefix. */
  name: string;
  /** The values by name, in the order of the start tag. Names include prefixes, and `xmlns` is an attribute as any other. */
  attributes: Record<string, string>;
  children: XmlNode[];
}

/** Text with its references decoded. */
export interface XmlText {
  type: 'text';
  value: string;
}

/** The text in `<![CDATA[...]]>`. */
export interface XmlCdata {
  type: 'cdata';
  value: string;
}

/** The text in `<!--...-->`. */
export interface XmlComment {
  type: 'comment';
  value: string;
}

/** `<?target data?>` */
export interface XmlProcessingInstruction {
  type: 'processing-instruction';
  target: string;
  /** Empty if there is only a target. */
  data: string;
}

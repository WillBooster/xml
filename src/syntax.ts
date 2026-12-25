/**
 * The deepest nesting of elements that is read and written. It keeps recursion over a tree, here and in callers, within
 * the call stack.
 */
export const MAX_DEPTH = 1000;

// The names of XML 1.0 (Fifth Edition). They cannot start with a digit, so an object keeps the order of such keys.
const NAME_START_CHARACTERS = String.raw`:A-Z_a-z\u{C0}-\u{D6}\u{D8}-\u{F6}\u{F8}-\u{2FF}\u{370}-\u{37D}\u{37F}-\u{1FFF}\u{200C}\u{200D}\u{2070}-\u{218F}\u{2C00}-\u{2FEF}\u{3001}-\u{D7FF}\u{F900}-\u{FDCF}\u{FDF0}-\u{FFFD}\u{10000}-\u{EFFFF}`;
export const NAME_PATTERN = String.raw`[${NAME_START_CHARACTERS}][${NAME_START_CHARACTERS}\-.0-9\u{B7}\u{300}-\u{36F}\u{203F}\u{2040}]*`;

/** Matches what no XML document can hold, not even as a character reference, such as most control characters. */
const FORBIDDEN_CHARACTER = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u;

// Matches every forbidden character, but also halves of allowed pairs. It is several times as fast as the exact pattern.
export const SUSPICIOUS_CHARACTERS = String.raw`\0-\x08\x0B\x0C\x0E-\x1F\uD800-\uDFFF\uFFFE\uFFFF`;
const SUSPICIOUS_CHARACTER = new RegExp(`[${SUSPICIOUS_CHARACTERS}]`);

export const RESERVED_TARGET = /^xml$/i;

export const DECLARATION_PATTERNS = {
  version: /^1\.[0-9]+$/,
  encoding: /^[A-Za-z][A-Za-z0-9._-]*$/,
  standalone: /^(?:yes|no)$/,
} as const;

/** Returns the index of the first forbidden character, or -1. */
export function findForbiddenCharacter(text: string): number {
  return SUSPICIOUS_CHARACTER.test(text) ? text.search(FORBIDDEN_CHARACTER) : -1;
}

/** Names the first forbidden character, such as `U+0000`. */
export function describeCharacter(text: string, index: number): string {
  return `U+${(text.codePointAt(index) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

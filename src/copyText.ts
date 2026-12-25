/* oxlint-disable unicorn/prefer-code-point -- Strings are copied by UTF-16 code units. */

/**
 * Engines represent a slice as a reference to the whole string, so a slice that a caller keeps would keep all of it in
 * memory. A string built by many small additions likewise keeps all of its parts, which take many times the memory of its
 * characters. Engines write plain characters only when `join` has something to join.
 */
export function copyText(text: string): string {
  return [text.charAt(0), text.slice(1)].join('');
}

/**
 * Does the same as `copyText(text.slice(start, end))`. Documents consist mostly of short strings, for which `join` takes
 * several times as long as a call with a fixed number of character codes.
 */
// code-gauge-allow duplicateLines -- Engines run a call with a fixed number of arguments much faster than a loop.
export function copyPart(text: string, start: number, end: number): string {
  switch (end - start) {
    case 1: {
      return String.fromCharCode(text.charCodeAt(start));
    }
    case 2: {
      return String.fromCharCode(text.charCodeAt(start), text.charCodeAt(start + 1));
    }
    case 3: {
      return String.fromCharCode(text.charCodeAt(start), text.charCodeAt(start + 1), text.charCodeAt(start + 2));
    }
    case 4: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3)
      );
    }
    case 5: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4)
      );
    }
    case 6: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4),
        text.charCodeAt(start + 5)
      );
    }
    case 7: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4),
        text.charCodeAt(start + 5),
        text.charCodeAt(start + 6)
      );
    }
    case 8: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4),
        text.charCodeAt(start + 5),
        text.charCodeAt(start + 6),
        text.charCodeAt(start + 7)
      );
    }
    case 9: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4),
        text.charCodeAt(start + 5),
        text.charCodeAt(start + 6),
        text.charCodeAt(start + 7),
        text.charCodeAt(start + 8)
      );
    }
    case 10: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4),
        text.charCodeAt(start + 5),
        text.charCodeAt(start + 6),
        text.charCodeAt(start + 7),
        text.charCodeAt(start + 8),
        text.charCodeAt(start + 9)
      );
    }
    case 11: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4),
        text.charCodeAt(start + 5),
        text.charCodeAt(start + 6),
        text.charCodeAt(start + 7),
        text.charCodeAt(start + 8),
        text.charCodeAt(start + 9),
        text.charCodeAt(start + 10)
      );
    }
    case 12: {
      return String.fromCharCode(
        text.charCodeAt(start),
        text.charCodeAt(start + 1),
        text.charCodeAt(start + 2),
        text.charCodeAt(start + 3),
        text.charCodeAt(start + 4),
        text.charCodeAt(start + 5),
        text.charCodeAt(start + 6),
        text.charCodeAt(start + 7),
        text.charCodeAt(start + 8),
        text.charCodeAt(start + 9),
        text.charCodeAt(start + 10),
        text.charCodeAt(start + 11)
      );
    }
    default: {
      return copyText(text.slice(start, end));
    }
  }
}

/**
 * Engines represent a slice as a reference to the whole string, so a slice that a caller keeps would keep all of it in
 * memory. A string built by many small additions likewise keeps all of its parts, which take many times the memory of its
 * characters. Engines write plain characters only when `join` has something to join.
 */
export function copyText(text: string): string {
  return [text.charAt(0), text.slice(1)].join('');
}

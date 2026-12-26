## Maintenance Scope

This package parses XML into an order-preserving tree and stringifies it. Keep these properties:

- No runtime dependencies, and only a few devDependencies: the package exists to reduce npm supply-chain risk.
- Only standard ECMAScript APIs, so that it runs in Node.js, Bun, browsers, and Cloudflare Workers.
- Parsing takes time linear in the input size.
- The tree takes little memory and never holds slices of a large input, which would keep all of it in memory. Verify a change to `src/parse.ts` or `src/stringify.ts` in both Node.js and Bun, since what is fast or small in one can be slow or large in the other.
- Only `parseWithEntities` accepts caller-supplied names for one or two literal XML characters. Keep `parse` strict.
- Malformed input throws an error with its position instead of being guessed at.
- Document type declarations are rejected, so entity expansion and external entities are impossible.
- Elements nested more than 1000 levels deep are rejected when reading and writing.
- What `stringify` writes, `parse` reads as an equal tree, except that empty texts disappear and adjacent texts become one. Anything else that XML cannot represent throws.

Judge a difference from fast-xml-parser by the XML 1.0 (Fifth Edition) specification, not by its behavior. Do not add namespace processing, character encodings, built-in HTML entities, leniency options, streaming, or pretty-printing. Do not copy or translate code from other XML libraries. Never commit the W3C test suite that `bun run test/ci-setup` downloads: its terms forbid it.

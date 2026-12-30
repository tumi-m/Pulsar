/**
 * Something as JSON, to go inside a <script>. A title is whatever a catalogue
 * says it is, and one that says "</script><script>…" ended ours and began its own.
 */
export const inScript = (x: unknown): string => JSON.stringify(x).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

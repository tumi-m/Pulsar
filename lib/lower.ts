/** Carrying on from what came before it: "Brushed drums" is a sentence's middle now, "DJ Premier" and "I" aren't. */
export const lower = (s: string) => (/^[A-Z][a-z]/.test(s) && !/^\S+(?:['’]s)?\s+[A-Z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

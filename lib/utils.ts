import { clsx } from "clsx";

/**
 * Class names, joined. It used to settle quarrels between them as well
 * (tailwind-merge), which takes its whole rule book to do: 30 ms of a phone's
 * time, spent inside the first tap on a record, and nothing here quarrels.
 */
export const cn = clsx;

/**
 * Making a date formatter costs far more than using one, and
 * `toLocaleDateString` makes one a call: labelling the grid that way took a
 * third of a second of every visit. Each is made once.
 */
export function dateFormat(options: Intl.DateTimeFormatOptions): (date: Date) => string {
  let format: Intl.DateTimeFormat | undefined;
  return (date) => {
    if (Number.isNaN(date.getTime())) return "Invalid Date";
    format ??= new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
    return format.format(date);
  };
}

const dayMonthYear = dateFormat({ month: "short", day: "numeric", year: "numeric" });

export function formatDate(dateStr: string): string {
  return dayMonthYear(new Date(dateStr + "T00:00:00Z"));
}

/**
 * When a record came out, as far as is known: nothing when nobody knows, and the
 * year alone when that is all there is, which is how a year is kept.
 */
export function releaseDate(date: string | null | undefined): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date) || date.startsWith("1900") || date.startsWith("0000")) return "";
  return date.slice(4, 10) === "-01-01" ? date.slice(0, 4) : formatDate(date.slice(0, 10));
}

/** A sentence with a machine's date in it, as somebody would say it: "out 2026-12-12" is out 12 December 2026. */
export function plainDates(text: string): string {
  return text.replace(/\b(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g, (_, y: string, m: string, d: string) => {
    const month = new Date(Date.UTC(2000, Number(m) - 1, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
    return `${Number(d)} ${month} ${y}`;
  });
}

/**
 * YYYY-MM-DD for the VIEWER's calendar day, `offsetDays` from `now`.
 *
 * These comparisons used toISOString(), which is the UTC date. In Johannesburg
 * a record released "today" stopped being Fresh at 02:00; in Los Angeles,
 * tomorrow's releases were marked Today from 17:00 the evening before. Release
 * dates are calendar days, so compare them to the viewer's calendar day.
 * Built from the local date parts (not now − 86400000) so a DST change can't
 * land "yesterday" on the same day.
 */
export function localISODate(now: number = Date.now(), offsetDays = 0): string {
  const d = new Date(now);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays);
  const mm = String(day.getMonth() + 1).padStart(2, "0");
  const dd = String(day.getDate()).padStart(2, "0");
  return `${day.getFullYear()}-${mm}-${dd}`;
}

export function isToday(dateStr: string, now: number = Date.now()): boolean {
  return dateStr === localISODate(now);
}

export function isYesterday(dateStr: string, now: number = Date.now()): boolean {
  return dateStr === localISODate(now, -1);
}

export const MOOD_COLORS: Record<string, { text: string; glow: string; bg: string }> = {
  euphoric:    { text: "text-butter",  glow: "shadow-[0_0_20px_rgba(255,223,158,0.4)]",   bg: "bg-butter/10" },
  melancholic: { text: "text-lilac",   glow: "shadow-[0_0_20px_rgba(169,155,255,0.4)]",   bg: "bg-lilac/10" },
  energetic:   { text: "text-rose",   glow: "shadow-[0_0_20px_rgba(255,111,145,0.4)]",   bg: "bg-rose/10" },
  ambient:     { text: "text-peach", glow: "shadow-[0_0_20px_rgba(255,171,143,0.4)]",  bg: "bg-peach/10" },
  raw:         { text: "text-rose",   glow: "shadow-[0_0_20px_rgba(255,111,145,0.4)]",   bg: "bg-rose/10" },
  cinematic:   { text: "text-peach", glow: "shadow-[0_0_20px_rgba(255,171,143,0.4)]",  bg: "bg-peach/10" },
  hypnotic:    { text: "text-aqua",  glow: "shadow-[0_0_20px_rgba(143,230,224,0.4)]",   bg: "bg-aqua/10" },
  tender:      { text: "text-ink",  glow: "shadow-[0_0_20px_rgba(246,241,255,0.3)]", bg: "bg-ink/5" },
};

export const MOOD_LABELS: Record<string, string> = {
  euphoric: "EUPHORIC",
  melancholic: "MELANCHOLIC",
  energetic: "ENERGETIC",
  ambient: "AMBIENT",
  raw: "RAW",
  cinematic: "CINEMATIC",
  hypnotic: "HYPNOTIC",
  tender: "TENDER",
};

// ─────────────────────────────────────────────
// Genre buckets — broad, data-driven categories used for filtering.
// The card still shows each release's full genre string; these are only
// the filter pills.
// ─────────────────────────────────────────────

export const GENRE_BUCKETS = [
  "Hip-Hop",
  "Afrobeats",
  "Amapiano",
  "House",
  "Electronic",
  "Reggae",
  "Soul / R&B",
  "Gospel",
  "Pop",
  "Rock",
  "Metal",
  "Jazz",
  "Blues",
  "Latin",
  "Classical",
  "Folk / Country",
] as const;

export type GenreBucket = (typeof GENRE_BUCKETS)[number];

// Ordered keyword rules — first match wins, so more specific buckets come first.
// A pattern is for a word that is also half of another: dub isn't dubstep, reggae
// isn't reggaeton, and spiritual jazz was never gospel.
const GENRE_RULES: { bucket: GenreBucket; keywords: (string | RegExp)[] }[] = [
  { bucket: "Amapiano", keywords: ["amapiano", "yanos", "private school piano"] },
  { bucket: "Afrobeats", keywords: ["afrobeat", "afrobeats", "afro-pop", "afropop", "afro-fusion", "naija", "highlife"] },
  { bucket: "Gospel", keywords: ["gospel", "worship", "praise", "christian", "spirituals", "hymn"] },
  { bucket: "Latin", keywords: ["reggaeton", "corridos", "norteño", "regional mexican", "flamenco"] },
  { bucket: "Hip-Hop", keywords: ["hip-hop", "hip hop", "rap", "trap", "drill", "boom bap"] },
  { bucket: "Reggae", keywords: ["reggae", "dancehall", "ragga", /\bdub\b/, /\bska\b/] },
  { bucket: "Metal", keywords: ["metal", "doom", "sludge", "stoner", "hardcore"] },
  { bucket: "House", keywords: ["house", "gqom", "kwaito", "afro house", "afro tech", "deep house", "soulful house"] },
  { bucket: "Electronic", keywords: ["electronic", "techno", "idm", "ambient", "dance", "disco", "synth", "edm", "trance", "dubstep", "drum and bass", "dnb", "electro"] },
  { bucket: "Soul / R&B", keywords: ["soul", "r&b", "rnb", "funk", "neo-soul", "motown"] },
  { bucket: "Latin", keywords: ["latin", "reggaeton", "salsa", "bachata", "cumbia", "bossa", "samba", "tango", "merengue"] },
  { bucket: "Blues", keywords: [/^(?!.*rock).*blues/] },
  { bucket: "Jazz", keywords: ["jazz", "bebop", /(?<!new jack )\bswing\b/, "big band"] },
  { bucket: "Classical", keywords: ["classical", "orchestra", "symphony", "opera", /\bbaroque(?! pop)/, "concerto", "chamber music"] },
  { bucket: "Folk / Country", keywords: ["folk", "country", "americana", "singer-songwriter", "bluegrass"] },
  { bucket: "Rock", keywords: ["rock", "punk", "grunge", "shoegaze", "psychedel", "indie", "alternative", "new wave", "art rock"] },
  { bucket: "Pop", keywords: ["pop", "k-pop", "j-pop"] },
  // Only when nothing above has it: these are filed by whatever else they are.
  { bucket: "Electronic", keywords: ["trip-hop", "trip hop", "chillwave", "downtempo", "uk garage", "2-step", "drum & bass", "jungle", "breakbeat", "grime"] },
  { bucket: "Jazz", keywords: ["fusion"] },
];

export function genreBucket(genre: string | null | undefined): GenreBucket | null {
  if (!genre) return null;
  const g = genre.toLowerCase();
  for (const rule of GENRE_RULES) {
    if (rule.keywords.some((k) => (typeof k === "string" ? g.includes(k) : k.test(g)))) return rule.bucket;
  }
  return null;
}

// Color theming per bucket (reuses the neon palette).
export const GENRE_COLORS: Record<GenreBucket, { text: string; bg: string }> = {
  "Hip-Hop":        { text: "text-butter",  bg: "bg-butter/10" },
  "Afrobeats":      { text: "text-butter",  bg: "bg-butter/10" },
  "Amapiano":       { text: "text-aqua",  bg: "bg-aqua/10" },
  "House":          { text: "text-lilac",   bg: "bg-lilac/10" },
  "Electronic":     { text: "text-lilac",   bg: "bg-lilac/10" },
  "Reggae":         { text: "text-aqua",  bg: "bg-aqua/10" },
  "Soul / R&B":     { text: "text-peach", bg: "bg-peach/10" },
  "Gospel":         { text: "text-butter",  bg: "bg-butter/10" },
  "Pop":            { text: "text-aqua",  bg: "bg-aqua/10" },
  "Rock":           { text: "text-rose",   bg: "bg-rose/10" },
  "Metal":          { text: "text-rose",   bg: "bg-rose/10" },
  "Jazz":           { text: "text-butter",  bg: "bg-butter/10" },
  "Blues":          { text: "text-lilac",   bg: "bg-lilac/10" },
  "Latin":          { text: "text-rose",   bg: "bg-rose/10" },
  "Classical":      { text: "text-ink",  bg: "bg-ink/5" },
  "Folk / Country": { text: "text-ink",  bg: "bg-ink/5" },
};

export const PLATFORM_META = {
  spotify: {
    label: "Spotify",
    color: "#1DB954",
    hoverBg: "hover:bg-[#1DB954]/20",
    icon: "spotify",
  },
  apple_music: {
    label: "Apple Music",
    color: "#FC3C44",
    hoverBg: "hover:bg-[#FC3C44]/20",
    icon: "apple",
  },
  tidal: {
    label: "Tidal",
    color: "#00FFFF",
    hoverBg: "hover:bg-[#00FFFF]/20",
    icon: "tidal",
  },
  soundcloud: {
    label: "SoundCloud",
    color: "#FF5500",
    hoverBg: "hover:bg-[#FF5500]/20",
    icon: "soundcloud",
  },
  youtube_music: {
    label: "YouTube Music",
    color: "#FF0000",
    hoverBg: "hover:bg-[#FF0000]/20",
    icon: "youtube",
  },
  boomplay: {
    label: "Boomplay",
    color: "#2F6BFF",
    hoverBg: "hover:bg-[#2F6BFF]/20",
    icon: "boomplay",
  },
};

/**
 * Boomplay search deep link.
 *
 * Boomplay has no public API, so like Tidal and SoundCloud this is a search
 * URL rather than a direct track link. It is worth having despite that:
 * Boomplay is the largest streaming service in Africa at roughly 95M monthly
 * active users, which is an order of magnitude more reach than Tidal, and it
 * is where a lot of Pulsar's amapiano, gqom, kwaito and SA gospel catalogue
 * actually lives.
 *
 * ⚠ UNVERIFIED PATH. This session could not reach boomplay.com — the egress
 * proxy refuses it — so the path below could not be confirmed against the live
 * site. It is deliberately the only place the format appears: if tapping a
 * Boomplay icon lands somewhere wrong, correct this one line and every link in
 * the app follows.
 */
export const BOOMPLAY_SEARCH_PATH = "https://www.boomplay.com/search/default/";

export const boomplaySearchUrl = (q: string): string =>
  `${BOOMPLAY_SEARCH_PATH}${encodeURIComponent(q)}`;

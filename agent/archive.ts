import { supabaseReader } from "../lib/supabase";

/** As many as the database gives in one go. */
const PAGE = 1_000;

/**
 * All of it, a page at a time, with the public key: it can read and nothing else.
 * Each page starts after the last one's end, by id. Counted from the start, a
 * record saved meanwhile moved everything along, and some came twice.
 */
export async function everything<T extends { id: string }>(columns: string): Promise<T[]> {
  const db = supabaseReader();
  const rows: T[] = [];
  for (;;) {
    let page = db.from("releases").select(columns).order("id").limit(PAGE);
    if (rows.length) page = page.gt("id", rows[rows.length - 1].id);
    const { data, error } = await page;
    if (error) throw new Error(`Failed to read the archive: ${error.message}`);
    rows.push(...((data as unknown as T[] | null) ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

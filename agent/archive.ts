import { supabase } from "../lib/supabase";

/** As many as the database gives in one go. */
const PAGE = 1_000;

/** All of it, a page at a time, with the public key: it can read and nothing else. */
export async function everything<T>(columns: string): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from("releases")
      .select(columns)
      .order("id")
      .range(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(`Failed to read the archive: ${error.message}`);
    rows.push(...((data as T[] | null) ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

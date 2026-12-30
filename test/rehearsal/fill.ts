/** Sixty thousand records and three hundred people, and how long the questions the app asks of them take. */
import { sql } from "../db/stand";

const WORDS = "velvet river midnight golden paper stone electric silver quiet burning hollow northern little broken crystal wild summer winter holy secret distant sweet lonely iron purple rising falling endless royal hidden savage gentle modern ancient cosmic silent frozen crimson pale drifting";
const person = "('00000000-0000-0000-0000-' || lpad(u::text, 12, '0'))::uuid";

export function fill(): void {
  sql(`
insert into auth.users(id) select ${person} from generate_series(1, 300) u;
insert into releases (artist, title, type, artwork_url, release_date, genre, tags, mood, spotify, created_at)
select initcap(w[1 + (i * 7) % 40] || ' ' || w[1 + (i / 40) % 40] || ' ' || (i % 977)), initcap(w[1 + (i * 13) % 40] || ' ' || w[1 + (i / 11) % 40] || ' ' || i), (array['album','single','ep'])[1 + i % 3],
  'https://is1-ssl.mzstatic.com/image/thumb/' || i || '.jpg', date '1960-01-01' + (i * 37 % 24400), (array['Rock','Jazz','House','Hip-Hop','Soul','Folk'])[1 + i % 6], array['x'], (array['raw','tender','ambient'])[1 + i % 3], 'https://open.spotify.com/album/' || i, now() - (i || ' minutes')::interval
from generate_series(1, 60000) i, (select string_to_array('${WORDS}', ' ') w) q;
insert into favorites (user_id, release, added_at) select ${person}, jsonb_build_object('id', 'r' || i, 'artist', 'A', 'title', repeat('t', 700)), now() - (i || ' minutes')::interval from generate_series(1, 300) u, generate_series(1, case when u = 1 then 3000 else 150 end) i;
insert into crates (user_id, name) select ${person}, 'c' || i from generate_series(1, 300) u, generate_series(1, 5) i;
insert into crate_items (crate_id, release) select c.id, jsonb_build_object('id', 'r' || i, 'title', repeat('t', 700)) from crates c, generate_series(1, 40) i;
vacuum analyze;`);
}

const ME = "00000000-0000-0000-0000-000000000001";
const AS_ME = `set local role authenticated; set local request.jwt.claims = '{"sub":"${ME}","role":"authenticated"}';`;
const holds = (w: string) => `(artist ilike '%${w}%' or title ilike '%${w}%' or genre ilike '%${w}%')`;
const NEWEST = "order by release_date desc, created_at desc";
const QUESTIONS: [what: string, as: string, query: string][] = [
  ["the wall, newest 300", "", `select * from releases ${NEWEST} limit 300`],
  ["the wall, one mood", "", `select * from releases where mood = 'raw' ${NEWEST} limit 60`],
  ["search, one word", "", `select * from releases where ${holds("velvet")} ${NEWEST} limit 60`],
  ["search, two words", "", `select * from releases where ${holds("velvet")} and ${holds("4021")} ${NEWEST} limit 60`],
  ["search, nothing there", "", `select * from releases where ${holds("zzqx")} ${NEWEST} limit 60`],
  ["one record by its name", "", "select id from releases where artist ilike 'Velvet River 41' and title ilike 'Nothing 9' order by created_at limit 50"],
  ["my hearts, a page", AS_ME, `select release from favorites where user_id = '${ME}' order by added_at desc, id limit 1000`],
  ["what is in my crates", AS_ME, `select crate_id, release from crate_items where crate_id in (select id from crates where user_id = '${ME}') order by added_at desc, id limit 1000`],
];

/** As the visitor, or the listener, who asks: row level security is part of what it costs. `whole`: it read the table from end to end. */
export function plans(): { what: string; ms: number; how: string; whole: boolean }[] {
  return QUESTIONS.map(([what, as, query]) => {
    const explain = () => sql(`begin; ${as} explain (analyze, buffers) ${query}; rollback;`);
    explain(); // once to warm it
    const plan = explain();
    const how = [...plan.matchAll(/(Seq Scan on \w+|(?:Index (?:Only )?|Bitmap Index )Scan (?:Backward )?(?:using|on) \w+)/g)].map((m) => m[1]);
    return { what, ms: Number(/Execution Time: ([\d.]+)/.exec(plan)![1]), how: [...new Set(how)].join(", "), whole: how.some((h) => /Seq Scan on (releases|favorites|crate_items)/.test(h)) };
  });
}

/**
 * A real database for the tests: Postgres 16 with PostgREST in front of it,
 * which is what Supabase is, and something between it and the app that can be
 * told to be slow, to fail, or to say nothing.
 *
 * Pretend databases agree with whatever the code believes. Ours did for months:
 * favourites had never once been saved, and every test of it passed.
 *
 *   npm run test:db
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";

const HOME = process.env.PULSAR_DB_DIR ?? "/var/tmp/pulsar-db";
const PG_PORT = 5544;
const REST_PORT = 5545;
export const DOOR_PORT = 5546;
export const URL_ = `http://127.0.0.1:${DOOR_PORT}`;
const SECRET = "only-for-tests-only-for-tests-only-for-tests";

const REST = "https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz";
const REST_SUM = "9f71269e61ac3a940281e93ff415760f5957e430e475ba4c3889f3ede7d5527c";

const root = typeof process.getuid === "function" && process.getuid() === 0;
/** Postgres won't be run by root. */
const as = (cmd: string, args: string[]) => (root ? (["runuser", ["-u", "postgres", "--", cmd, ...args]] as const) : ([cmd, args] as const));
const run = (cmd: string, args: string[], input?: string) => {
  const [c, a] = as(cmd, args);
  return execFileSync(c, a as string[], { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 28 });
};

function bin(): string {
  const at = "/usr/lib/postgresql";
  const v = existsSync(at) ? readdirSync(at).filter((x) => existsSync(`${at}/${x}/bin/postgres`)).sort((a, b) => Number(b) - Number(a))[0] : undefined;
  if (!v) throw new Error("These tests need Postgres: apt-get install postgresql");
  return `${at}/${v}/bin`;
}

/** Run SQL as the owner. Rows come back as lines, columns split by a tab. */
export function sql(text: string, db = "pulsar"): string {
  return run(`${bin()}/psql`, ["-h", "127.0.0.1", "-p", String(PG_PORT), "-U", "postgres", "-X", "-q", "-A", "-t", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", "-"], text).replace(/\n$/, "");
}
export const rows = (text: string, db?: string): string[][] => sql(text, db).split("\n").filter(Boolean).map((l) => l.split("\t"));

export const file = (name: string) => readFileSync(path.join(process.cwd(), name), "utf8");
export const SCHEMA = () => file("supabase/schema.sql");

/** An empty Supabase project called `db`. */
export function project(db: string): void {
  sql(`drop database if exists ${db} with (force)`, "postgres");
  sql(`create database ${db}`, "postgres");
  sql(file("test/db/supabase.sql"), db);
}

/** Its shape, as Postgres writes it down, less what changes from one asking to the next and the order columns were added in. */
export const shape = (db: string): string =>
  run(`${bin()}/pg_dump`, ["-h", "127.0.0.1", "-p", String(PG_PORT), "-U", "postgres", "-s", "--no-owner", "--no-comments", db])
    .split("\n")
    .filter((l) => l.trim() && !/^(--|SET |SELECT pg_catalog|\\(un)?restrict)/.test(l))
    .join("\n")
    .replace(/^(CREATE TABLE .*\(\n)([^]*?)(?=\n\);)/gm, (_, head: string, body: string) => head + body.split("\n").map((l) => l.replace(/,$/, "")).sort().join("\n"));

const b64 = (x: string | Buffer) => Buffer.from(x).toString("base64url");
/** A key as Supabase signs them: anon, service_role, or somebody signed in. */
export function key(role: "anon" | "service_role" | "authenticated", sub?: string, hours = 1): string {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify({ role, ...(sub ? { sub } : {}), exp: Math.floor(Date.now() / 1000) + 3600 * hours }));
  return `${head}.${body}.${createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url")}`;
}

/** What the door does to the next requests that fit, instead of or before letting them in. */
export interface Fault {
  /** "POST /favorites": the method, or none for any, and part of the address. */
  on: string;
  /** Wait this long first. */
  ms?: number;
  /** Answer with this. 0: say nothing, ever. -1: drop the connection. */
  status?: number;
  /** Let it in and do the work, and then lose the answer. */
  lose?: boolean;
  /** How many of them. Default 1. */
  times?: number;
}
const faults: Fault[] = [];
const came: { method: string; path: string }[] = [];
/** The door is in another process from the tests, so it is spoken to through itself. */
const tell = async (what: string, body: unknown = null) => (await fetch(`${URL_}/__${what}`, { method: "POST", body: JSON.stringify(body) })).json();
export const fault = (f: Fault): Promise<unknown> => tell("fault", f);
/** No more faults, and forget who came. */
export const calm = (): Promise<unknown> => tell("calm");
/** Every request that came to the door, oldest first. */
export const seen = (): Promise<typeof came> => tell("seen");

const fits = (f: Fault, method: string, url: string) => {
  const [m, p] = f.on.includes(" ") ? f.on.split(" ") : ["", f.on];
  return (!m || m === method) && url.includes(p);
};

function door(): http.Server {
  return http.createServer((req, res) => {
    const url = (req.url ?? "/").replace(/^\/rest\/v1/, "");
    const method = req.method ?? "GET";
    const parts: Buffer[] = [];
    req.on("data", (d: Buffer) => parts.push(d));
    req.on("end", () => {
      if (url.startsWith("/__")) {
        if (url === "/__fault") faults.push(JSON.parse(Buffer.concat(parts).toString()) as Fault);
        else if (url === "/__calm") faults.length = came.length = 0;
        return void res.end(JSON.stringify(came));
      }
      came.push({ method, path: url });
      const i = faults.findIndex((f) => fits(f, method, url));
      const f = i < 0 ? undefined : faults[i];
      if (f) {
        f.times = (f.times ?? 1) - 1;
        if (f.times <= 0) faults.splice(i, 1);
      }
      const go = () => {
        if (f?.status === 0) return; // and there it stays
        if (f?.status === -1) return void req.socket.destroy();
        if (f?.status) return void res.writeHead(f.status, { "Content-Type": "application/json" }).end(JSON.stringify({ message: "the door says no" }));
        const on = http.request({ host: "127.0.0.1", port: REST_PORT, path: url, method, headers: { ...req.headers, host: "x" } }, (r) => {
          if (f?.lose) return void (r.resume(), r.on("end", () => req.socket.destroy()));
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        });
        on.on("error", () => res.writeHead(502).end());
        on.end(Buffer.concat(parts));
      };
      if (f?.ms) setTimeout(go, f.ms);
      else go();
    });
  });
}

const until = async (what: string, ok: () => Promise<boolean> | boolean, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await Promise.resolve().then(ok).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${what} didn't start`);
};

async function postgrest(): Promise<string> {
  const at = `${HOME}/postgrest`;
  if (existsSync(at)) return at;
  const res = await fetch(REST).catch(() => null);
  const tar = res?.ok ? Buffer.from(await res.arrayBuffer()) : execFileSync("curl", ["-sSfL", REST], { maxBuffer: 1 << 26 });
  const sum = createHash("sha256").update(tar).digest("hex");
  if (sum !== REST_SUM) throw new Error(`PostgREST isn't the one expected: ${sum}`);
  writeFileSync(`${at}.tar.xz`, tar);
  execFileSync("tar", ["xJf", `${at}.tar.xz`, "-C", HOME]);
  return at;
}

let rest: ChildProcess | null = null;
let front: http.Server | null = null;

/** Start it all, with the schema in it. */
export async function up(): Promise<void> {
  const data = `${HOME}/pg`;
  mkdirSync(HOME, { recursive: true });
  if (root) execFileSync("chown", ["postgres", HOME]);
  if (!existsSync(`${data}/PG_VERSION`)) run(`${bin()}/initdb`, ["-D", data, "-A", "trust", "-E", "UTF8", "--locale=C.UTF-8", "-U", "postgres"]);
  const running = () => sql("select 1", "postgres") === "1";
  if (!(await Promise.resolve().then(running).catch(() => false))) {
    // stdio ignored: the server would otherwise hold ours open for good.
    const [c, a] = as(`${bin()}/pg_ctl`, ["-D", data, "-w", "-l", `${HOME}/pg.log`, "-o", `-p ${PG_PORT} -k ${HOME} -c listen_addresses=127.0.0.1 -c max_connections=60 -c fsync=off -c deadlock_timeout=200ms`, "start"]);
    execFileSync(c, a as string[], { stdio: "ignore" });
  }
  await until("Postgres", running);
  project("pulsar");
  sql(SCHEMA());
  const conf = `${HOME}/postgrest.conf`;
  writeFileSync(conf, `db-uri = "postgres://authenticator:x@127.0.0.1:${PG_PORT}/pulsar"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\nserver-port = ${REST_PORT}\ndb-max-rows = 1000\ndb-pool = 10\n`);
  rest = spawn(await postgrest(), [conf], { stdio: "ignore" });
  await until("PostgREST", async () => (await fetch(`http://127.0.0.1:${REST_PORT}/releases?limit=1`)).ok);
  front = door();
  await new Promise<void>((ok) => front!.listen(DOOR_PORT, "127.0.0.1", ok));
}

export async function down(): Promise<void> {
  front?.closeAllConnections();
  front?.close();
  rest?.kill();
  if (process.env.PULSAR_DB_KEEP) return;
  const [c, a] = as(`${bin()}/pg_ctl`, ["-D", `${HOME}/pg`, "-m", "fast", "-w", "stop"]);
  execFileSync(c, a as string[], { stdio: "ignore" });
}

/** For poking at it by hand: `npx tsx test/db/stand.ts` and leave it running. */
if (process.argv[1] && /stand\.ts$/.test(process.argv[1])) void up().then(() => console.log(`Up: ${URL_}\nANON=${key("anon")}\nSERVICE=${key("service_role")}`));

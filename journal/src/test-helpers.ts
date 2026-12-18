import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import {
	constants,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { reconcileAlarms } from "./alarms";
import { inTransaction, open } from "./db";
import issues from "./fixtures/issues.json";
import { trustedAuthors } from "./input-files";
import { collectIssueMarkers, extractMarkers } from "./markers";

export { issues };

export function must<T>(value: T | null | undefined): T {
	if (value === null || value === undefined)
		throw new Error("expected a value");
	return value;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

// Wraps a list of issues into the object form that sync reads. A comment that lacks an id or the reaction lists gets them.
export function issuesForm(list: unknown[], writers: string[] = []) {
	const comment = (c: unknown, n: unknown, at: number) =>
		isObject(c)
			? { id: `IC_${n}_${at}`, approvedBy: [], rejectedBy: [], ...c }
			: c;
	const issue = (i: unknown) =>
		isObject(i) && Array.isArray(i.comments)
			? { ...i, comments: i.comments.map((c, at) => comment(c, i.number, at)) }
			: i;
	return { writers, issues: list.map(issue) };
}

export const issueOf = (n: number) => must(issues.find((i) => i.number === n));

export const ROOT = join(import.meta.dir, "..", "..");
export const JOURNAL = join(ROOT, "journal");
export const LAW = join(ROOT, "skills", "lawman-law", "references");
const SRC = join(JOURNAL, "src", "journal.ts");
const HARNESS = `
const j = await import(${JSON.stringify(SRC)});
j.COMMANDS["open-db"] = () => { j.open().close(); };
process.exitCode = j.main(["open-db"]);
`;

export let dir: string;
export let dbFile: string;

export function tempDb(): void {
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "lawman-test-"));
		dbFile = join(dir, "journal.sqlite");
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));
}

// the functions under test find the database as the journal does, with the main precinct added
export function tempEnvDb(): void {
	tempDb();
	beforeEach(() => {
		process.env.LAWMAN_DB = dbFile;
		addPrecincts({ main: 1 });
	});
	afterEach(() => {
		delete process.env.LAWMAN_DB;
	});
}

export function env(
	extra: Record<string, string> = {},
): Record<string, string> {
	return { PATH: process.env.PATH ?? "", ...extra };
}

// The journal finds its database and its commands beside the runtime that runs it
// when `LAWMAN_DB` is unset. A copy of the runtime in a folder of its own keeps a
// run with no database path off the files of the machine. `test-teardown.ts` removes
// the copy once the run ends, because `bun test` fires no `exit` hook.
let runtime: string | undefined;
function ownRuntime(): string {
	if (runtime === undefined) {
		const root = mkdtempSync(join(tmpdir(), "lawman-runtime-"));
		mkdirSync(join(root, "bin"));
		runtime = join(root, "bin", "bun");
		copyFileSync(process.execPath, runtime, constants.COPYFILE_FICLONE);
	}
	return runtime;
}
export const removeRuntime = () =>
	runtime &&
	rmSync(dirname(dirname(runtime)), { recursive: true, force: true });

export function cli(
	args: string[],
	extra: Record<string, string> = {},
	stdin?: string,
) {
	const r = Bun.spawnSync([ownRuntime(), "src/journal.ts", ...args], {
		cwd: JOURNAL,
		env: env(extra),
		stdin: stdin === undefined ? undefined : Buffer.from(stdin),
	});
	return {
		code: r.exitCode,
		out: r.stdout.toString(),
		err: r.stderr.toString(),
	};
}

export function harness(extra: Record<string, string>) {
	return Bun.spawn(["bun", "-e", HARNESS], {
		cwd: JOURNAL,
		env: env(extra),
		stdout: "pipe",
		stderr: "pipe",
	});
}

export function tables(db: Database): string[] {
	const rows = db
		.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
		.all() as { name: string }[];
	return rows.map((r) => r.name);
}

export function userVersion(db: Database): number {
	return (db.query("PRAGMA user_version").get() as { user_version: number })
		.user_version;
}

export function run(args: string[]) {
	return cli(args, { LAWMAN_DB: dbFile });
}

export function addPrecincts(weights: Record<string, number>): void {
	for (const [name, weight] of Object.entries(weights)) {
		expect(
			run([
				"precinct",
				"add",
				name,
				"--repo",
				`o/${name}`,
				"--weight",
				String(weight),
			]).code,
		).toBe(0);
	}
}

export const ACTING = "octocat-lawman";

// the set of authors that one login alone makes trusted
export const trustedOnly = (login: string) => trustedAuthors(null, login);

export const SHA = "0123456789abcdef0123456789abcdef01234567";
export const MARKER_TIME = "2026-10-14T09:30:00Z";
export const AT = `at=${MARKER_TIME}`;
// the body check sets the marker time to its clock, so a test fixes the clock.
// LAWMAN_NOW needs LAWMAN_DB, and lint-body opens no database.
export const lintBodyAt = (clock: string, input: string, ...args: string[]) =>
	cli(
		["lint-body", ...args],
		{ LAWMAN_DB: ":memory:", LAWMAN_NOW: clock },
		input,
	);
export const LEAD_ID = "src/a.rs::f::dead-code";
export const lead = (extra = "", id = LEAD_ID) =>
	`<!-- lawman: role=patrol stage=lead department=core id=${id} sha=${SHA} ${AT}${extra} -->`;
export const ret = (extra = "") =>
	`<!-- lawman: role=judge stage=return to=patrol round=1 ${AT}${extra} -->`;
export const mark = (role: string, stage: string, extra = "") =>
	`<!-- lawman: role=${role} stage=${stage}${extra} ${AT} -->`;
export const caseMark = () => mark("investigation", "case", ` sha=${SHA}`);
export const charge = () => mark("prosecutor", "charge", ` sha=${SHA}`);
export const decline = () => mark("prosecutor", "decline");
export const returnTo = (to: string, round = 1, role = "prosecutor") =>
	mark(role, "return", ` to=${to} round=${round}`);
export const defence = () => mark("defender", "defence", ` sha=${SHA}`);
export const refute = () => mark("defender", "refute");
export const conviction = () => mark("court", "conviction", ` sha=${SHA}`);
export const acquittal = () => mark("court", "acquittal");
export const entry = () => mark("clerk", "entry");
export const noEntry = () => mark("clerk", "no-entry");

export function collect(n: number) {
	return collectIssueMarkers(issueOf(n), trustedOnly(ACTING));
}

export const rounds = (n: number) =>
	collect(n).markers.map((m) => m.marker.fields.round);

export function carrier(text: string, author = ACTING) {
	return extractMarkers(
		{ text, createdAt: "2026-10-14T09:00:00Z", rank: 0, author },
		trustedOnly(ACTING),
	);
}

export const BASE = "2026-05-01T00:00:00Z";
export const later = (hours: number, seconds = 0) =>
	new Date(Date.parse(BASE) + hours * 3600 * 1000 + seconds * 1000)
		.toISOString()
		.replace(".000Z", "Z");
export const call = (clock: string, args: string[], stdin = "") =>
	cli(args, { LAWMAN_DB: dbFile, LAWMAN_NOW: clock }, stdin);
// The alarms as the starts compute them, in this process: the journal has no alarm command.
// The journal alarms, then the host alarms of every precinct.
export function alarm(clock: string, ...flags: string[]) {
	const saved = process.env.LAWMAN_DB;
	process.env.LAWMAN_DB = dbFile;
	const db = open(dbFile);
	try {
		const precincts = new Set(
			(db.query("SELECT name FROM precincts").all() as { name: string }[]).map(
				(r) => r.name,
			),
		);
		const lines = inTransaction(db, () =>
			(["journal", precincts] as const).flatMap((scope) =>
				reconcileAlarms(db, clock, flags.includes("--repeat"), scope),
			),
		);
		return { code: 0, out: lines.map((l) => `${l}\n`).join(""), err: "" };
	} finally {
		db.close();
		if (saved === undefined) delete process.env.LAWMAN_DB;
		else process.env.LAWMAN_DB = saved;
	}
}
export const seed = (body: (db: Database) => void) => {
	const db = open(dbFile);
	body(db);
	db.close();
};
export const rows = (sql: string) => {
	const db = open(dbFile);
	const result = db.query(sql).all() as Record<string, unknown>[];
	db.close();
	return result;
};
export const precinct = (db: Database, name: string) =>
	db.run("INSERT INTO precincts (name, repo, weight) VALUES (?, ?, 1)", [
		name,
		`o/${name}`,
	]);
export const WAITS_SPEC = "pull request waits for a vote on its newest spec";
export const WAITS_WORK =
	"pull request waits for a review of its finished work";
export const cachePull = (
	p: string,
	number: number,
	issues: number[],
	spec: string,
	work = "todo",
	specId = "-",
) =>
	seed((db) =>
		db.run(
			"INSERT INTO pulls (precinct, number, issues, spec, work, spec_id) VALUES (?, ?, ?, ?, ?, ?)",
			[p, number, issues.join(","), spec, work, specId],
		),
	);
export const tick = (
	db: Database,
	role: string,
	startedAt: string,
	endedAt: string | null,
	outcome: string | null,
	p: string | null = null,
) =>
	db.run(
		"INSERT INTO ticks (role, precinct, started_at, ended_at, outcome) VALUES (?, ?, ?, ?, ?)",
		[role, p, startedAt, endedAt, outcome],
	);

type OrderFields = {
	at?: string;
	department?: string;
	issue?: number;
	takenAt?: string;
	outcome?: string;
};
export const order = (
	db: Database,
	precinctName: string,
	role: string,
	f: OrderFields = {},
) =>
	db.run(
		"INSERT INTO dispatches (at, precinct, role, department, issue, taken_at, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)",
		[
			f.at ?? BASE,
			precinctName,
			role,
			f.department ?? null,
			f.issue ?? null,
			f.takenAt ?? null,
			f.outcome ?? null,
		],
	);

const PEM = { format: "pem" } as const;
const PUBLIC = { publicKeyEncoding: { type: "spki", ...PEM } } as const;
const P256 = { namedCurve: "P-256", ...PUBLIC } as const;

// key blocks are made at run time, so no tracked file holds a key header
export const PRIVATE_KEYS: [string, () => string][] = [
	[
		"an EC SEC1 key",
		() =>
			generateKeyPairSync("ec", {
				...P256,
				privateKeyEncoding: { type: "sec1", ...PEM },
			}).privateKey,
	],
	[
		"an Ed25519 PKCS8 key",
		() =>
			generateKeyPairSync("ed25519", {
				...PUBLIC,
				privateKeyEncoding: { type: "pkcs8", ...PEM },
			}).privateKey,
	],
	[
		"an encrypted PKCS8 key",
		() =>
			generateKeyPairSync("ec", {
				...P256,
				privateKeyEncoding: {
					type: "pkcs8",
					...PEM,
					cipher: "aes-256-cbc",
					passphrase: "passphrase",
				},
			}).privateKey,
	],
	[
		"a PGP key block",
		() => {
			const kind = ["PGP", "PRIVATE", "KEY", "BLOCK"].join(" ");
			const body = Buffer.from("k".repeat(96)).toString("base64");
			return [
				`-----BEGIN ${kind}-----`,
				"",
				body,
				"=AbCd",
				`-----END ${kind}-----`,
			].join("\n");
		},
	],
];

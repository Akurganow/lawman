import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import pkg from "../package.json";
import {
	dbPath,
	EXIT,
	Fail,
	inTransaction,
	MIGRATIONS,
	now,
	open,
	probeLine,
} from "./db";
import {
	cli,
	dbFile,
	harness,
	tables,
	tempDb,
	userVersion,
} from "./test-helpers";

tempDb();

describe("exit codes", () => {
	test("table matches the contract", () => {
		expect(EXIT).toEqual({
			OK: 0,
			USAGE: 1,
			DUPLICATE_ORDER: 2,
			SYNC_INPUT: 4,
			COMMAND: 5,
			SCHEMA: 6,
			LINT_BODY: 7,
			LINT_PAGE: 8,
		});
	});
});

const pullRow = {
	precinct: "p",
	number: 3,
	spec: "up",
	work: "todo",
	spec_id: "-",
	body: "",
	url: null,
	raw_sha: null,
	withheld: 0,
	traced: 0,
	files: null,
	trusted: 0,
	spec_paths: "[]",
};

const migrateFrom = (version: number, inserts: string[]) => {
	const old = new Database(dbFile);
	for (const sql of MIGRATIONS.slice(0, version)) old.run(sql);
	old.run(`PRAGMA user_version = ${version}`);
	for (const sql of inserts) old.run(sql);
	const before = Object.fromEntries(
		tables(old).map((t) => [t, old.query(`SELECT * FROM ${t}`).all()]),
	);
	old.close();
	const db = open(dbFile);
	expect(userVersion(db)).toBe(MIGRATIONS.length);
	return { before, db };
};

describe("open", () => {
	const seedSchema = (version: number) => {
		const old = new Database(dbFile);
		for (const sql of MIGRATIONS.slice(0, version)) old.run(sql);
		old.run(`PRAGMA user_version = ${version}`);
		old.run(
			"INSERT INTO issues (precinct, issue, state, title, created_at) VALUES ('p', 7, 'OPEN', 't', 'c')",
		);
		old.close();
	};
	test("fresh database reaches the current user_version", () => {
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		expect(tables(db)).toEqual(
			expect.arrayContaining([
				"alarms",
				"dispatches",
				"issues",
				"markers",
				"precincts",
				"roles",
				"ticks",
			]),
		);
		db.close();
	});

	test("sets WAL, busy timeout and foreign keys", () => {
		const db = open(dbFile);
		expect(db.query("PRAGMA journal_mode").get()).toEqual({
			journal_mode: "wal",
		});
		expect(db.query("PRAGMA busy_timeout").get()).toEqual({ timeout: 5000 });
		expect(db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
		db.close();
	});

	test("database at version 0 with no tables migrates and keeps its rows", () => {
		const legacy = new Database(dbFile);
		legacy.run("CREATE TABLE legacy (x INTEGER)");
		legacy.run("INSERT INTO legacy VALUES (42)");
		legacy.close();
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		expect(db.query("SELECT x FROM legacy").get()).toEqual({ x: 42 });
		db.close();
	});

	test("reopening a migrated database changes nothing", () => {
		open(dbFile).close();
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		db.close();
	});

	test("migration 1 enforces one open order per precinct, role and issue", () => {
		const db = open(dbFile);
		db.run("INSERT INTO precincts (name, repo, weight) VALUES ('p', 'o/p', 1)");
		const add = (issue: number | null) =>
			db.run(
				"INSERT INTO dispatches (at, precinct, role, issue) VALUES ('t', 'p', 'patrol', ?)",
				[issue],
			);
		add(null);
		expect(() => add(null)).toThrow();
		add(7);
		expect(() => add(7)).toThrow();
		db.close();
	});

	test("migration 1 allows one open alarm per kind and ref", () => {
		const db = open(dbFile);
		const raise = () =>
			db.run(
				"INSERT INTO alarms (kind, ref, detail, raised_at, notified_at) VALUES ('k', 'r', 'd', 't', 't')",
			);
		raise();
		expect(() => raise()).toThrow();
		db.run("UPDATE alarms SET cleared_at = 't'");
		raise();
		db.close();
	});

	test("migration 3 keeps the data of a schema 2 database and adds replied_at", () => {
		seedSchema(2);
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		expect(
			db.query("SELECT issue, title, replied_at FROM issues").all(),
		).toEqual([{ issue: 7, title: "t", replied_at: null }]);
		db.close();
	});

	test("migration 4 keeps the data of a schema 3 database and adds pulls", () => {
		seedSchema(3);
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		expect(db.query("SELECT issue, title FROM issues").all()).toEqual([
			{ issue: 7, title: "t" },
		]);
		db.run(
			"INSERT INTO pulls (precinct, number, issues, spec) VALUES ('p', 3, '7,9', 'up')",
		);
		expect(db.query("SELECT * FROM pulls").all()).toEqual([
			{ ...pullRow, issues: "7,9" },
		]);
		expect(() =>
			db.run(
				"INSERT INTO pulls (precinct, number, issues, spec) VALUES ('p', 3, '', 'none')",
			),
		).toThrow();
		db.close();
	});

	test("migration 5 keeps the pulls of a schema 4 database and adds work and spec_id", () => {
		const old = new Database(dbFile);
		for (const sql of MIGRATIONS.slice(0, 4)) old.run(sql);
		old.run("PRAGMA user_version = 4");
		old.run(
			"INSERT INTO pulls (precinct, number, issues, spec) VALUES ('p', 3, '7', 'up')",
		);
		old.close();
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		expect(db.query("SELECT * FROM pulls").all()).toEqual([
			{ ...pullRow, issues: "7" },
		]);
		db.run(
			"INSERT INTO pulls (precinct, number, issues, spec, work, spec_id) VALUES ('p', 4, '', 'up', 'ready', 'IC_1')",
		);
		db.close();
	});

	test("migration 6 keeps the roles of a schema 5 database and adds an empty checked_at", () => {
		const old = new Database(dbFile);
		for (const sql of MIGRATIONS.slice(0, 5)) old.run(sql);
		old.run("PRAGMA user_version = 5");
		old.run("INSERT INTO roles (name, every_minutes) VALUES ('patrol', 30)");
		old.close();
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		expect(db.query("SELECT * FROM roles").all()).toEqual([
			{ name: "patrol", every_minutes: 30, checked_at: null, checks: 0 },
		]);
		db.close();
	});

	test("migration 7 keeps the issues of a schema 6 database and adds empty answer and answer_id", () => {
		seedSchema(6);
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		expect(
			db.query("SELECT issue, title, answer, answer_id FROM issues").all(),
		).toEqual([{ issue: 7, title: "t", answer: null, answer_id: null }]);
		db.close();
	});

	test("database newer than the binary fails with the schema code", () => {
		const newer = new Database(dbFile);
		newer.run(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
		newer.close();
		try {
			open(dbFile);
			throw new Error("open did not fail");
		} catch (e) {
			expect(e).toBeInstanceOf(Fail);
			expect((e as Fail).code).toBe(EXIT.SCHEMA);
		}
	});

	test("two processes opening the same new database both succeed", async () => {
		const procs = Array.from({ length: 4 }, () =>
			harness({ LAWMAN_DB: dbFile }),
		);
		const codes = await Promise.all(procs.map((p) => p.exited));
		expect(codes).toEqual([0, 0, 0, 0]);
		const db = open(dbFile);
		expect(userVersion(db)).toBe(MIGRATIONS.length);
		db.close();
	});

	test("migration 8 keeps every row of a schema 7 database and adds empty texts", () => {
		const { before, db } = migrateFrom(7, [
			"INSERT INTO precincts (name, repo, weight, credit, synced_at) VALUES ('p', 'o/p', 2, 1, 't')",
			"INSERT INTO roles (name, every_minutes, checked_at) VALUES ('patrol', 30, 't')",
			"INSERT INTO dispatches (at, precinct, role, issue) VALUES ('t', 'p', 'patrol', 7)",
			"INSERT INTO ticks (role, precinct, started_at, outcome, report) VALUES ('patrol', 'p', 't', 'silent', 'r')",
			"INSERT INTO alarms (kind, ref, detail, raised_at, notified_at) VALUES ('k', 'r', 'd', 't', 't')",
			"INSERT INTO pauses (started_at) VALUES ('t')",
			"INSERT INTO issues (precinct, issue, state, title, created_at, replied_at, answer, answer_id) VALUES ('p', 7, 'OPEN', 't', 'c', 'r', 'up', 'IC_1')",
			"INSERT INTO markers (precinct, issue, ord, role, stage, fields, raw) VALUES ('p', 7, 'o', 'patrol', 'lead', '{}', 'raw')",
			"INSERT INTO pulls (precinct, number, issues, spec, work, spec_id) VALUES ('p', 3, '7', 'up', 'ready', 'IC_2')",
		]);
		const added: Record<string, object> = {
			issues: { body: "", url: null, raw_sha: null, withheld: 0 },
			pulls: {
				body: "",
				url: null,
				raw_sha: null,
				withheld: 0,
				traced: 0,
				files: null,
				trusted: 0,
				spec_paths: "[]",
			},
			ticks: { dispatch: null, parts: null },
			precincts: {
				pulls_synced_at: null,
				constitution_cause: null,
				sync_failures: 0,
				foreign_markers: 0,
			},
			roles: { checks: 0 },
		};
		for (const [table, list] of Object.entries(before)) {
			expect(list).toHaveLength(1);
			const after = db.query(`SELECT * FROM ${table}`).all();
			expect(after).toEqual(
				list.map((row) => ({ ...(row as object), ...added[table] })),
			);
		}
		expect(db.query("SELECT * FROM comments").all()).toEqual([]);
		db.close();
	});
});

describe("migration 9", () => {
	test("keeps every row of a schema 8 database and adds no order and no parts to its ticks", () => {
		const { before, db } = migrateFrom(8, [
			"INSERT INTO precincts (name, repo, weight, credit, synced_at) VALUES ('p', 'o/p', 2, 1, 't')",
			"INSERT INTO roles (name, every_minutes, checked_at) VALUES ('patrol', 30, 't')",
			"INSERT INTO dispatches (at, precinct, role, issue, taken_at) VALUES ('t', 'p', 'patrol', 7, 't')",
			"INSERT INTO ticks (role, precinct, department, started_at, ended_at, outcome, report) VALUES ('patrol', 'p', 'core', 't', 'e', 'silent', 'r')",
			"INSERT INTO ticks (role, started_at) VALUES ('clerk', 't')",
			"INSERT INTO alarms (kind, ref, detail, raised_at, notified_at) VALUES ('k', 'r', 'd', 't', 't')",
			"INSERT INTO pauses (started_at) VALUES ('t')",
			"INSERT INTO issues (precinct, issue, state, title, created_at, replied_at, answer, answer_id, body) VALUES ('p', 7, 'OPEN', 't', 'c', 'r', 'up', 'IC_1', 'b')",
			"INSERT INTO markers (precinct, issue, ord, role, stage, fields, raw) VALUES ('p', 7, 'o', 'patrol', 'lead', '{}', 'raw')",
			"INSERT INTO pulls (precinct, number, issues, spec, work, spec_id, body) VALUES ('p', 3, '7', 'up', 'ready', 'IC_2', 'b')",
			"INSERT INTO comments (precinct, kind, number, id, author, at, body) VALUES ('p', 'issue', 7, 'IC_1', 'a', 't', 'b')",
		]);
		const added: Record<string, object> = {
			ticks: { dispatch: null, parts: null },
			precincts: {
				pulls_synced_at: null,
				constitution_cause: null,
				sync_failures: 0,
				foreign_markers: 0,
			},
			roles: { checks: 0 },
			issues: { url: null, raw_sha: null, withheld: 0 },
			pulls: {
				url: null,
				raw_sha: null,
				withheld: 0,
				traced: 0,
				files: null,
				trusted: 0,
				spec_paths: "[]",
			},
			comments: { raw_sha: null, withheld: 0, url: null },
		};
		for (const [table, list] of Object.entries(before)) {
			expect(list.length).toBeGreaterThan(0);
			expect(db.query(`SELECT * FROM ${table}`).all()).toEqual(
				list.map((row) => ({ ...(row as object), ...added[table] })),
			);
		}
		db.close();
	});
});

describe("migration 15", () => {
	test("clears the pulls sync time of every precinct and keeps the issues sync time", () => {
		const last = 14;
		const old = new Database(dbFile);
		for (const sql of MIGRATIONS.slice(0, last)) old.run(sql);
		old.run(`PRAGMA user_version = ${last}`);
		old.run(
			"INSERT INTO precincts (name, repo, weight, synced_at, pulls_synced_at) VALUES ('p', 'o/p', 1, 'i', 'p')",
		);
		old.close();
		const db = open(dbFile);
		expect(
			db.query("SELECT synced_at, pulls_synced_at FROM precincts").all(),
		).toEqual([{ synced_at: "i", pulls_synced_at: null }]);
		db.close();
	});
});

test("a write that finds the disk full reports that cause", () => {
	const db = open(dbFile);
	// SQLite raises a limit below the current size to that size, so the file cannot grow
	db.run("PRAGMA max_page_count = 1");
	expect(() =>
		inTransaction(db, () =>
			db.run("INSERT INTO roles (name, every_minutes) VALUES (?, 1)", [
				"x".repeat(100_000),
			]),
		),
	).toThrow("database or disk is full");
	db.close();
});

describe("probe", () => {
	test("probe prints the version, schema and journal mode, leaves no row and refuses an argument", () => {
		const db = open(dbFile);
		expect(probeLine(db)).toBe(
			`journal ${pkg.version} schema ${MIGRATIONS.length} wal`,
		);
		expect(db.query("SELECT count(*) AS n FROM roles").get()).toEqual({ n: 0 });
		db.close();
		expect(cli(["probe", "extra"]).code).toBe(1);
	});

	test("exits 1 when LAWMAN_DB is set", () => {
		const r = cli(["probe"], { LAWMAN_DB: dbFile });
		expect(r.code).toBe(1);
		expect(r.err).toContain("LAWMAN_DB");
	});
});

describe("paths and clock", () => {
	test("default database sits one directory above the binary directory", () => {
		expect(dbPath({}, "/opt/lawman/bin/journal")).toBe(
			"/opt/lawman/journal.sqlite",
		);
	});

	test("LAWMAN_DB overrides the default", () => {
		expect(
			dbPath({ LAWMAN_DB: "/x/y.sqlite" }, "/opt/lawman/bin/journal"),
		).toBe("/x/y.sqlite");
	});

	test("now returns ISO UTC seconds from the system clock", () => {
		expect(now({})).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
	});

	test("now reads LAWMAN_NOW only with LAWMAN_DB and drops sub-second digits", () => {
		const env = { LAWMAN_DB: "x", LAWMAN_NOW: "2026-01-02T03:04:05.678Z" };
		expect(now(env)).toBe("2026-01-02T03:04:05Z");
	});

	test("now rejects LAWMAN_NOW without LAWMAN_DB", () => {
		expect(() => now({ LAWMAN_NOW: "2026-01-02T03:04:05Z" })).toThrow(Fail);
	});

	test("now rejects an unparsable LAWMAN_NOW", () => {
		try {
			now({ LAWMAN_DB: "x", LAWMAN_NOW: "yesterday" });
			throw new Error("now did not fail");
		} catch (e) {
			expect((e as Fail).code).toBe(EXIT.USAGE);
		}
	});
});

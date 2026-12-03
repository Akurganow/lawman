import type { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { open } from "./db";
import { takeableOrders, takeOrder } from "./dispatch";
import { inproc } from "./inproc";
import { creditVisit } from "./precincts";
import {
	addPrecincts,
	alarm,
	BASE,
	dbFile,
	later,
	must,
	order,
	rows,
	run,
	seed,
	tempDb,
	tick,
} from "./test-helpers";

tempDb();

function credits(): Record<string, number> {
	const rows = run(["precinct", "list"])
		.out.trim()
		.split("\n")
		.map((l) => l.split("\t"));
	return Object.fromEntries(rows.map((r) => [r[0], Number(r[3])]));
}

function tally(picks: (string | undefined)[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const p of picks) if (p) counts[p] = (counts[p] ?? 0) + 1;
	return counts;
}

const START_MS = Date.parse("2026-03-01T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
const START = iso(START_MS);
const UNEVEN_STEP_SECONDS = (i: number) => ((i * 7919) % 100003) + 1;

// One patrol take as the start does it; the closed order is replaced by a new one on the precinct.
function visit(db: Database, stamp: string): string | undefined {
	const first = takeableOrders(db, "patrol")[0];
	if (first === undefined) return undefined;
	takeOrder(db, "patrol", first.id, stamp);
	db.run(
		"UPDATE dispatches SET outcome = 'silent', closed_at = ? WHERE id = ?",
		[stamp, first.id],
	);
	order(db, first.precinct, "patrol", { at: stamp });
	return first.precinct;
}

function cycles(
	weights: Record<string, number>,
	count: number,
	stepSeconds: (i: number) => number,
): string[] {
	const db = open(dbFile);
	for (const [name, weight] of Object.entries(weights)) {
		db.run("INSERT INTO precincts (name, repo, weight) VALUES (?, ?, ?)", [
			name,
			`o/${name}`,
			weight,
		]);
		order(db, name, "patrol", { at: START });
	}
	const picks: string[] = [];
	let ms = START_MS;
	for (let i = 0; i < count; i++) {
		ms += stepSeconds(i) * 1000;
		picks.push(String(visit(db, iso(ms))));
	}
	db.close();
	return picks;
}

describe("precinct and role commands", () => {
	test("add then list shows name, repo, weight, credit and synced_at ordered by name", () => {
		addPrecincts({ zeta: 1, alpha: 2 });
		expect(run(["precinct", "list"]).out).toBe(
			"alpha\to/alpha\t2\t0\t\nzeta\to/zeta\t1\t0\t\n",
		);
	});

	test("duplicate add exits 1", () => {
		addPrecincts({ alpha: 1 });
		expect(
			run(["precinct", "add", "alpha", "--repo", "o/other", "--weight", "1"])
				.code,
		).toBe(1);
		expect(
			run(["precinct", "add", "beta", "--repo", "o/alpha", "--weight", "1"])
				.code,
		).toBe(1);
	});

	test("invalid arguments exit 1", () => {
		const bad = [
			["precinct", "add", "Bad", "--repo", "o/r", "--weight", "1"],
			["precinct", "add", "ok", "--repo", "nope", "--weight", "1"],
			["precinct", "add", "ok", "--repo", "o/r", "--weight", "-1"],
			["precinct", "add", "ok", "--repo", "o/r", "--weight", "1.5"],
			["precinct", "add", "ok", "--repo", "o/r", "--weight", "x"],
			["precinct", "add", "ok", "--repo", "o/r"],
			["precinct", "add", "ok", "--weight", "1"],
			[
				"precinct",
				"add",
				"ok",
				"--repo",
				"o/r",
				"--weight",
				"1",
				"--bogus",
				"2",
			],
			["precinct", "set", "missing", "--weight", "1"],
			["precinct", "set", "Bad", "--weight", "1"],
			["precinct", "bogus"],
			["role", "set", "patrol", "--every", "0"],
			["role", "set", "patrol", "--every", "-5"],
			["role", "set", "patrol", "--every", "1.5"],
			["role", "set", "Patrol", "--every", "5"],
			["role", "set", "patrol"],
			["role", "unset"],
			["role", "unset", "Patrol"],
			["role", "unset", "patrol", "--every", "5"],
			["role", "unset", "a", "b"],
		];
		for (const args of bad) expect([args, run(args).code]).toEqual([args, 1]);
	});

	test("role set keeps the check time of an existing role", () => {
		run(["role", "set", "patrol", "--every", "30"]);
		const db = open(dbFile);
		db.run("UPDATE roles SET checked_at = '2026-05-01T00:00:00Z'");
		db.close();
		expect(run(["role", "set", "patrol", "--every", "45"]).code).toBe(0);
		const after = open(dbFile);
		expect(
			after.query("SELECT every_minutes, checked_at FROM roles").all(),
		).toEqual([{ every_minutes: 45, checked_at: "2026-05-01T00:00:00Z" }]);
		after.close();
	});

	test("role unset deletes the row of one role and leaves the ticks", () => {
		run(["role", "set", "patrol", "--every", "30"]);
		run(["role", "set", "oversight", "--every", "10"]);
		seed((db) => tick(db, "oversight", BASE, later(0, 60), "found"));
		const unset = run(["role", "unset", "oversight"]);
		expect([unset.code, unset.out, unset.err]).toEqual([0, "", ""]);
		const state = () => ({
			roles: rows("SELECT name, every_minutes FROM roles"),
			ticks: rows("SELECT role FROM ticks"),
		});
		const after = state();
		expect(after).toEqual({
			roles: [{ name: "patrol", every_minutes: 30 }],
			ticks: [{ role: "oversight" }],
		});
		for (const role of ["oversight", "ghost"]) {
			const again = run(["role", "unset", role]);
			expect([again.code, again.out, again.err]).toEqual([0, "", ""]);
			expect(state()).toEqual(after);
		}
	});

	test("role unset ends the silence alarm of the role", () => {
		run(["role", "set", "oversight", "--every", "10"]);
		seed((db) => tick(db, "oversight", BASE, BASE, "found"));
		expect(alarm(later(1)).out).toMatch(/^ALARM role-silent oversight /);
		const unset = inproc(later(1), ["role", "unset", "oversight"]);
		expect([unset.code, unset.out]).toEqual([0, ""]);
		expect(alarm(later(1)).out).toBe("");
	});

	test("precinct set updates weight and resets every credit to 0", () => {
		addPrecincts({ a: 2, b: 1 });
		seed((db) => creditVisit(db, ["a", "b"], "a"));
		expect(Object.values(credits()).some((c) => c !== 0)).toBe(true);
		expect(run(["precinct", "set", "b", "--weight", "7"]).code).toBe(0);
		expect(credits()).toEqual({ a: 0, b: 0 });
		expect(run(["precinct", "list"]).out).toContain("b\to/b\t7\t0");
	});

	test("precinct set --repo moves the address and keeps the weight and the credit", () => {
		addPrecincts({ a: 2, b: 1 });
		seed((db) => creditVisit(db, ["a", "b"], "a"));
		const before = credits();
		expect(run(["precinct", "set", "b", "--repo", "o/moved"]).code).toBe(0);
		expect(credits()).toEqual(before);
		expect(run(["precinct", "list"]).out).toContain("b\to/moved\t1\t");
		expect(run(["precinct", "set", "b", "--repo", "o/a"]).code).toBe(1);
		expect(run(["precinct", "set", "b"]).code).toBe(1);
	});
});

describe("the patrol take", () => {
	const takeable = () => {
		const db = open(dbFile);
		const names = takeableOrders(db, "patrol").map((o) => o.precinct);
		db.close();
		return names;
	};

	test("a precinct of weight 0 and an empty journal have no takeable patrol order", () => {
		expect(takeable()).toEqual([]);
		addPrecincts({ idle: 0 });
		seed((db) => order(db, "idle", "patrol"));
		expect(takeable()).toEqual([]);
		addPrecincts({ busy: 1 });
		seed((db) => order(db, "busy", "patrol"));
		expect(takeable()).toEqual(["busy"]);
	});

	test("weights 4/3/2: the first nine picks hold each precinct 4, 3 and 2 times", () => {
		const picks = cycles({ a: 4, b: 3, c: 2 }, 9, () => 60);
		expect(tally(picks)).toEqual({ a: 4, b: 3, c: 2 });
	});

	test("the first takeable order is the precinct with the most credit plus weight", () => {
		const db = open(dbFile);
		for (const [name, weight] of [
			["a", 4],
			["b", 3],
			["c", 2],
		] as const) {
			db.run("INSERT INTO precincts (name, repo, weight) VALUES (?, ?, ?)", [
				name,
				`o/${name}`,
				weight,
			]);
			order(db, name, "patrol");
		}
		const picks = [];
		for (let i = 0; i < 3; i++) picks.push(visit(db, START));
		db.close();
		expect(picks).toEqual(["a", "b", "c"]);
	});

	test("weights 5/3/2 over 1000 cycles keep their shares and ignore the clock", () => {
		const weights = { a: 5, b: 3, c: 2 };
		const frozen = cycles(weights, 1000, () => 0);
		expect(tally(frozen)).toEqual({ a: 500, b: 300, c: 200 });
		rmSync(dbFile);
		expect(cycles(weights, 1000, UNEVEN_STEP_SECONDS)).toEqual(frozen);
	});

	test("a precinct with a taken patrol order is admitted and untaken orders come first", () => {
		addPrecincts({ a: 3, b: 2, c: 1 });
		const db = open(dbFile);
		try {
			order(db, "a", "patrol", { takenAt: START });
			order(db, "b", "patrol");
			order(db, "c", "patrol");
			expect(takeableOrders(db, "patrol").map((o) => o.precinct)).toEqual([
				"b",
				"c",
				"a",
			]);
			const first = must(takeableOrders(db, "patrol")[0]);
			takeOrder(db, "patrol", first.id, START);
		} finally {
			db.close();
		}
		// every admitted precinct gains its weight, the taken one loses the sum
		expect(credits()).toEqual({ a: 3, b: -4, c: 1 });
	});

	test("an open order of another role does not exclude the precinct", () => {
		addPrecincts({ a: 1 });
		seed((db) => {
			order(db, "a", "duty-desk", { takenAt: START });
			order(db, "a", "patrol");
		});
		expect(takeable()).toEqual(["a"]);
	});

	test("an open order for an issue is takeable", () => {
		addPrecincts({ a: 1 });
		seed((db) => order(db, "a", "patrol", { issue: 5 }));
		expect(takeable()).toEqual(["a"]);
	});

	test("ties go to the smaller name", () => {
		addPrecincts({ b: 1, a: 1 });
		seed((db) => {
			order(db, "b", "patrol");
			order(db, "a", "patrol");
		});
		expect(takeable()).toEqual(["a", "b"]);
	});
});

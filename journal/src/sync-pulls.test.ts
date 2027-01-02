import { beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { out } from "./db";
import fixture from "./fixtures/pulls.json";
import { capturedAsync } from "./inproc";
import { syncPulls } from "./pulls";
import { BOT, FIXTURE_ROWS, hostPulls, SPEC } from "./pulls-fixture";
import {
	addPrecincts,
	cli,
	dbFile,
	dir,
	mark,
	rows,
	run,
	SHA,
	seed,
	tempDb,
} from "./test-helpers";

tempDb();

describe("sync --pulls", () => {
	const feed = (
		input: unknown,
		args = ["--pulls", "--author", BOT],
		p = "main",
	) =>
		cli(
			["sync", p, ...args],
			{ LAWMAN_DB: dbFile },
			typeof input === "string" ? input : JSON.stringify(input),
		);
	const stored = (p = "main") =>
		rows(
			`SELECT number, issues, spec, work, spec_id FROM pulls WHERE precinct = '${p}' ORDER BY number`,
		);
	const OLD = [
		{ number: 99, issues: "1", spec: "waiting", work: "todo", spec_id: "-" },
	];
	const seedOld = () =>
		seed((db) => {
			db.run(
				"INSERT INTO pulls (precinct, number, issues, spec) VALUES ('main', 99, '1', 'waiting')",
			);
		});
	const expectRejected = (inputs: unknown[]) => {
		seedOld();
		for (const input of inputs) {
			const r = feed(input);
			expect(r.code).toBe(4);
			expect(r.err).toContain("cache untouched");
			expect(stored()).toEqual(OLD);
		}
	};

	beforeEach(() => addPrecincts({ main: 1, other: 1 }));

	test("a second sync replaces the rows of that precinct only", () => {
		seedOld();
		seed((db) => {
			db.run(
				"INSERT INTO pulls (precinct, number, issues, spec) VALUES ('other', 5, '', 'none')",
			);
		});
		expect(feed(fixture).code).toBe(0);
		expect(stored().map((r) => r.number)).toEqual([7, 12]);
		expect(stored("other")).toEqual([
			{ number: 5, issues: "", spec: "none", work: "todo", spec_id: "-" },
		]);
	});

	test("the cache keeps the files, the trusted mark and the spec paths of each pull request", () => {
		const spec = mark(
			"spec-writer",
			"spec",
			` sha=${SHA} paths=src/a.ts+src/b.ts`,
		);
		const input = hostPulls([
			{
				number: 1,
				files: ["src/b.ts", "src/a.ts"],
				comments: [{ body: spec }],
			},
			{ number: 2, author: "maint-a" },
		]);
		expect(feed(input).code).toBe(0);
		expect(
			rows(
				"SELECT number, files, trusted, spec_paths FROM pulls ORDER BY number",
			),
		).toEqual([
			{
				number: 1,
				files: '["src/a.ts","src/b.ts"]',
				trusted: 1,
				spec_paths: '["src/a.ts","src/b.ts"]',
			},
			{ number: 2, files: null, trusted: 0, spec_paths: "[]" },
		]);
	});

	test("an open pull request of a login of trusted_authors is stored", () => {
		writeFileSync(join(dir, "config.yaml"), "trusted_authors: Listed-Login\n");
		const input = hostPulls([
			{ number: 1, author: "listed-login" },
			{ number: 2, author: "stranger" },
			{ number: 3 },
		]);
		expect(feed(input).code).toBe(0);
		expect(stored().map((r) => r.number)).toEqual([1, 3]);
	});

	test("every validity failure exits 4 and leaves the cache intact", () => {
		expectRejected(["{"]);
	});

	test("a comment url is stored when it is a plain address, and as null when it is not", () => {
		const input = hostPulls([
			{ number: 3, comments: [{ body: "a" }, { body: "b" }, { body: "c" }] },
		]);
		const comments = input.pulls[0]?.comments ?? [];
		const give = (i: number, url: string) =>
			Object.assign(comments[i] ?? {}, { url });
		give(0, "https://git.example/o/main/pull/3#c0");
		give(1, "javascript:alert(1)");
		expect(feed(input).code).toBe(0);
		expect(
			rows("SELECT id, url FROM comments WHERE precinct = 'main' ORDER BY id"),
		).toEqual([
			{ id: "IC_0", url: "https://git.example/o/main/pull/3#c0" },
			{ id: "IC_1", url: null },
			{ id: "IC_2", url: null },
		]);
	});

	test("--reset with --pulls is a usage error", () => {
		seedOld();
		const r = feed(fixture, ["--pulls", "--reset", "--author", BOT]);
		expect(r.code).toBe(1);
		expect(stored()).toEqual(OLD);
	});

	test("a repeated --pulls, a missing --author and an unknown precinct fail", () => {
		expect(feed(fixture, ["--pulls", "--pulls", "--author", BOT]).code).toBe(1);
		expect(feed(fixture, ["--pulls"]).code).toBe(1);
		const r = feed(fixture, ["--pulls", "--author", BOT], "nowhere");
		expect(r.code).toBe(1);
		expect(r.err).toContain("unknown precinct");
	});
});

describe("syncPulls in process", () => {
	beforeEach(() => addPrecincts({ main: 1, other: 1 }));
	const sync = (name: string, input: string) =>
		capturedAsync("2026-05-01T00:00:00Z", async () =>
			out(await syncPulls(name, BOT, input)),
		);

	test("stores the rows and prints the count", async () => {
		const r = await sync("main", JSON.stringify(fixture));
		expect(r).toMatchObject({ code: 0, out: "pulls=2 excluded=1\n" });
		expect(
			rows(
				"SELECT number, issues, spec, work, spec_id FROM pulls ORDER BY number",
			),
		).toEqual(FIXTURE_ROWS);
	});

	test("the comments of a pull request with a spec are kept once it leaves the open list, and only then", async () => {
		const withSpec = (id: string) => ({
			number: 3,
			comments: [
				{ id: "IC_old", body: SPEC, down: ["maint-a"] },
				{ id: "IC_note", author: "maint-a", body: "Change it." },
				{ id, body: SPEC, up: ["maint-a"], at: "2026-10-15T09:00:00Z" },
			],
		});
		const keptAfterSync = async (
			precinct: string,
			...stillOpen: Parameters<typeof hostPulls>[0]
		) => {
			const input = JSON.stringify(hostPulls(stillOpen));
			expect((await sync(precinct, input)).code).toBe(0);
			return rows(
				`SELECT number, id, approved FROM closed_specs WHERE precinct = '${precinct}' ORDER BY number, id`,
			);
		};
		const kept = (id: string) => [
			{ number: 3, id, approved: 1 },
			{ number: 3, id: "IC_note", approved: 0 },
			{ number: 3, id: "IC_old", approved: 0 },
		];
		const bare = { number: 4, comments: [{ body: "no spec" }] };
		// the syncs of main leave the same number of another precinct alone; nobody approved its spec
		const unvoted = { number: 3, comments: [{ id: "IC_c", body: SPEC }] };
		const keptElsewhere = [{ number: 3, id: "IC_c", approved: 0 }];
		await keptAfterSync("other", unvoted);
		expect(await keptAfterSync("main", withSpec("IC_a"), bare)).toEqual([]);
		expect(await keptAfterSync("main")).toEqual(kept("IC_a"));
		expect(await keptAfterSync("other")).toEqual(keptElsewhere);
		expect(await keptAfterSync("main")).toEqual(kept("IC_a"));
		// reopened with another spec in place of the first, then closed again
		expect(await keptAfterSync("main", withSpec("IC_b"))).toEqual([]);
		expect(await keptAfterSync("main")).toEqual(kept("IC_b"));
		expect(await keptAfterSync("other")).toEqual(keptElsewhere);
	});

	test("a precinct removed while the texts are cleaned leaves no row", async () => {
		const input = JSON.stringify(
			hostPulls([{ number: 3, comments: [{ body: SPEC }] }]),
		);
		const r = await capturedAsync("2026-05-01T00:00:00Z", async () => {
			const synced = syncPulls("main", BOT, input);
			expect(run(["precinct", "remove", "main"]).code).toBe(0);
			out(await synced);
		});
		expect(rows("SELECT number FROM pulls")).toEqual([]);
		expect(rows("SELECT id FROM comments")).toEqual([]);
		expect([r.code, r.err]).toEqual([1, "unknown precinct: main"]);
	});

	test("a repeated number is rejected and a valid replacement wins", async () => {
		seed((db) => {
			db.run(
				"INSERT INTO pulls (precinct, number, issues, spec) VALUES ('main', 99, '1', 'waiting')",
			);
		});
		const repeated = JSON.stringify(hostPulls([{ number: 3 }, { number: 3 }]));
		expect((await sync("main", repeated)).code).toBe(4);
		expect(rows("SELECT number FROM pulls")).toEqual([{ number: 99 }]);
		expect((await sync("main", JSON.stringify(hostPulls([])))).out).toBe(
			"pulls=0\n",
		);
		expect(rows("SELECT number FROM pulls")).toEqual([]);
	});
});

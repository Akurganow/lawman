import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linksOf } from "./kept";
import {
	command,
	configs,
	RECORDS,
	recording,
} from "./operations-test-fixture";
import { addPrecincts, dbFile, rows, seed, tempDb } from "./test-helpers";

tempDb();
// the functions under test find the database and the commands as the journal does
beforeEach(() => {
	process.env.LAWMAN_DB = dbFile;
	addPrecincts({ main: 1 });
});
afterEach(() => {
	delete process.env.LAWMAN_DB;
});

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const AT = "2026-10-14T09:00:00Z";
const PULL = { number: 7, mergedAt: AT, title: "Title", closes: [3] };

// the command answers with the file beside it and notes each start and the commits it was asked
const answering = (operation: "links", answer: unknown, extra = "") => {
	command(
		configs("main"),
		operation,
		recording(`printf '%s\n' "$*" >> asked\ncat ${operation}.json\n${extra}`),
	);
	writeFileSync(
		join(configs("main"), `${operation}.json`),
		JSON.stringify(answer),
	);
};
const lines = (file: string) =>
	readFileSync(join(configs("main"), file), "utf8")
		.split("\n")
		.filter(Boolean);
const starts = () => lines(RECORDS).length;
const keptRows = () => rows("SELECT key FROM kept ORDER BY key");

describe("link facts", () => {
	const answer = {
		commits: [
			{ commit: A, pulls: [PULL] },
			{ commit: B, pulls: [] },
		],
	};

	test("a non-empty link is kept; an empty link and an omitted commit are asked again", async () => {
		answering("links", answer);
		const first = await linksOf("main", [A, B, C]);
		expect(first).toEqual({
			entries: [{ commit: A, pulls: [PULL], kept: false }],
			empty: [B],
			unread: [C],
			blocks: [],
		});
		// the host answers only for the commits it is asked about
		writeFileSync(
			join(configs("main"), "links.json"),
			JSON.stringify({ commits: [{ commit: B, pulls: [] }] }),
		);
		const second = await linksOf("main", [A, B, C]);
		expect(second.entries).toEqual([{ commit: A, pulls: [PULL], kept: true }]);
		expect(second).toMatchObject({ empty: [B], unread: [C] });
		expect(lines("asked")).toEqual([`${A} ${B} ${C}`, `${B} ${C}`]);
		expect(keptRows()).toEqual([{ key: A }]);
	});

	test("when every commit is kept the command does not run", async () => {
		answering("links", { commits: [{ commit: A, pulls: [PULL] }] });
		await linksOf("main", [A]);
		const again = await linksOf("main", [A, A]);
		expect(again.entries).toHaveLength(1);
		expect(starts()).toBe(1);
	});

	test("a commit that is not a full id is never kept", async () => {
		answering("links", { commits: [{ commit: "main", pulls: [PULL] }] });
		await linksOf("main", ["main"]);
		expect((await linksOf("main", ["main"])).entries[0]?.kept).toBe(false);
		expect(starts()).toBe(2);
		expect(keptRows()).toEqual([]);
	});

	test("a dropped entry leaves its commit unread, while the others are kept", async () => {
		answering("links", {
			commits: [
				{ commit: "a b", pulls: [PULL] },
				{ commit: A, pulls: [PULL] },
			],
		});
		const r = await linksOf("main", [A, B]);
		expect(r).toMatchObject({ unread: [B] });
		expect(keptRows()).toEqual([{ key: A }]);
	});

	test("a kept link that the reader no longer accepts is replaced by the fresh answer", async () => {
		answering("links", { commits: [{ commit: A, pulls: [PULL] }] });
		await linksOf("main", [A]);
		seed((db) => {
			db.run("UPDATE kept SET answer = '{'");
		});
		expect((await linksOf("main", [A])).entries[0]?.kept).toBe(false);
		expect((await linksOf("main", [A])).entries[0]?.kept).toBe(true);
		expect(starts()).toBe(2);
	});

	test("a pull request listed twice for a commit, and a closed issue listed twice, stand once", async () => {
		answering("links", {
			commits: [{ commit: A, pulls: [{ ...PULL, closes: [3, 3, 4] }, PULL] }],
		});
		expect((await linksOf("main", [A])).entries[0]?.pulls).toEqual([
			{ ...PULL, closes: [3, 4] },
		]);
	});

	test("the commits are asked in batches of 500, and a failed batch leaves only its commits unread", async () => {
		const commits = Array.from({ length: 1100 }, (_, i) =>
			i.toString(16).padStart(40, "0"),
		);
		// the third batch holds the last commit, which makes the command fail
		const last = commits[1099] ?? "";
		command(
			configs("main"),
			"links",
			[
				`printf '%s\n' "$#" >> asked`,
				`case " $* " in *" ${last} "*) exit 3;; esac`,
				`printf '{"commits":['`,
				"sep=",
				'for c in "$@"; do',
				`  printf '%s{"commit":"%s","pulls":[{"number":7,"mergedAt":"${AT}","title":"T","closes":[]}]}' "$sep" "$c"`,
				"  sep=,",
				"done",
				`printf ']}'`,
			].join("\n"),
		);
		const r = await linksOf("main", commits);
		expect(lines("asked")).toEqual(["500", "500", "100"]);
		expect(r.entries).toHaveLength(1000);
		expect(r.unread).toEqual(commits.slice(1000));
		// the refusal of the one failed batch stands once
		expect(r.blocks).toEqual([
			{ line: "links failed reason=exit" },
			expect.anything(),
		]);
	});

	test("a changed command file drops the reuse", async () => {
		answering("links", { commits: [{ commit: A, pulls: [PULL] }] });
		await linksOf("main", [A]);
		command(
			configs("main"),
			"links",
			`${recording("cat links.json")}\n# a new version`,
		);
		expect((await linksOf("main", [A])).entries[0]?.kept).toBe(false);
		expect(rows("SELECT DISTINCT checksum FROM kept")).toHaveLength(2);
	});

	test("no command leaves every asked commit unread with the not-read line", async () => {
		const r = await linksOf("main", [A]);
		expect(r.unread).toEqual([A]);
		expect(r.blocks).toEqual([
			{ line: expect.stringMatching(/^links empty: do it yourself: /) },
		]);
	});
});

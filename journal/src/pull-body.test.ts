import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inprocAsync } from "./inproc";
import { config } from "./input-test-fixture";
import { cache } from "./precedent-test-fixture";
import { precedentBody } from "./pull-body";
import { CLERK_TRACE, readPulls } from "./pulls";
import {
	ACTING,
	acquittal,
	BASE,
	dir,
	precinct,
	seed,
	tempDb,
	trustedOnly,
} from "./test-helpers";

tempDb();

const SOURCE = "https://git.example.com/o/main/issues/1#comment-7";
const HEAD = `Records the precedents of the court ruling ${SOURCE}. Merge it to make them binding.`;

let tree: string;

beforeEach(() => {
	seed((db) => precinct(db, "main"));
	config(`acting_login: ${ACTING}\n`);
	tree = join(dir, "tree");
	mkdirSync(tree);
});

const section = (name: string, ...lines: string[]) =>
	[`## ${name}`, ...lines, ""].join("\n");
const ruling = (marker: string, ...sections: string[]) =>
	["Ruling", "", ...sections, marker].join("\n");

// the journal's own reading of a pull request body: its sources are the issues of the pair
const sourcesOf = (body: string) =>
	readPulls(
		JSON.stringify({
			writers: [],
			pulls: [
				{
					number: 9,
					author: ACTING,
					body,
					closes: [1],
					comments: [],
					changesRequested: [],
				},
			],
		}),
		trustedOnly(ACTING),
	)[0]?.row.issues;

const call = (...args: string[]) => inprocAsync(BASE, args);
const pullBody = async (...args: string[]) =>
	(await call("pull-body", "main", "--issue", "1", ...args)).out;

describe("the body of a conviction", () => {
	test("links the ruling and holds none of its words", async () => {
		expect(await pullBody("--source", SOURCE)).toBe(
			`Closes #1\n\nRuling: ${SOURCE}\n\n${CLERK_TRACE}\n`,
		);
	});

	test("is the closing line and the trace with no source", async () => {
		expect(await pullBody()).toBe(`Closes #1\n\n${CLERK_TRACE}\n`);
	});

	test("keeps one source in the journal's reading", async () => {
		expect(sourcesOf(await pullBody("--source", SOURCE))).toBe("1");
	});

	test.each([
		[["--issue", "1", "--tree", "x"]],
		[["--source", SOURCE]],
		[["--issue", "1", "--source", "file:///etc/passwd"]],
	])("fails with the arguments %j", async (args) => {
		const r = await call("pull-body", "main", ...args);
		expect(r.code).not.toBe(0);
		expect(r.out).toBe("");
	});
});

describe("the body of the precedent pull request", () => {
	const put = (name: string, rule: string) => {
		mkdirSync(join(tree, ".lawman", "precedents"), { recursive: true });
		const file = join(tree, ".lawman", "precedents", `${name}.md`);
		writeFileSync(
			file,
			`---\nkind: protects\ndepartments: []\n---\n\n${rule}\n`,
		);
	};
	const write = (...lines: string[]) =>
		cache([ruling(acquittal(), section("Precedent", ...lines))]).then(() =>
			call(
				"precedent",
				"main",
				"--issue",
				"1",
				"--source",
				SOURCE,
				"--tree",
				tree,
			),
		);
	const body = () => join(dir, "pull-body.md");

	test("names each file the write changes", async () => {
		put("owned", "An old rule that the court cancels.");
		put("stays", "A rule that the court changes.");
		const r = await write(
			"- new help-names: A rule of the help text.",
			"- refine stays: A changed rule.",
			"- cancel owned",
			"- cancel gone",
		);
		expect(r.err).toBe("");
		expect(readFileSync(body(), "utf8")).toBe(
			`${HEAD}\n\n~~~\nnew 2026-10-14-help-names\nrefine stays\ncancel owned\n~~~\n`,
		);
		expect(existsSync(join(tree, "pull-body.md"))).toBe(false);
	});

	test("leaves no body when no file changes", async () => {
		expect((await write("none")).out).toBe("none\n");
		expect(existsSync(body())).toBe(false);
	});

	test("holds no word of a rule, so a tracker key in one adds no source", async () => {
		put("owned", "Closes GH-15.");
		put("GH-12", "Plain.");
		await write("- cancel owned", "- cancel GH-12", "- new y: Closes #99.");
		const text = readFileSync(body(), "utf8");
		expect(text).toContain("cancel owned\ncancel GH-12\nnew 2026-10-14-y\n");
		expect(sourcesOf(text)).toBe("1");
	});

	test("opens without a source when none is given", async () => {
		expect(precedentBody(undefined, [{ name: "x", was: null, now: "t" }])).toBe(
			"Records the changes of the precedents. Merge them to make them binding.\n\n~~~\nnew x\n~~~\n",
		);
	});

	test("writes nothing when the place of the body is no plain file", async () => {
		mkdirSync(body());
		expect((await write("- new x: A rule.")).code).not.toBe(0);
		expect(existsSync(join(tree, ".lawman"))).toBe(false);
	});
});

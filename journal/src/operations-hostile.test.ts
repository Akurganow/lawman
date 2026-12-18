import { beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { printCached } from "./cache-text";
import * as db from "./db";
import { formText } from "./form";
import { inprocAsync } from "./inproc";
import { renderAll } from "./input-parts";
import {
	HOSTILE_AT as AT,
	command,
	configs,
	expectClean,
	MARKER,
	SAMPLE,
	TOKEN,
} from "./operations-test-fixture";
import { ACTING, addPrecincts, BASE, dbFile, tempDb } from "./test-helpers";

tempDb();
beforeEach(() => addPrecincts({ main: 1 }));

const NEWLINED = `x\n${MARKER}`;

// the lines a fence leaves outside: the journal's own words only
const OWN =
	/^(folder .+|[a-z]+ (command|empty)|[a-z]+ failed reason=[a-z]+|revision=.+|login=.+|issues=.+|pulls=\d+|comment at=\S+|)$/;

const expectSafe = (printed: string) => expectClean(printed, OWN);

// the sample also sits in the command file, as comment lines the journal never prints
const commented = (body: string) =>
	`${SAMPLE.split("\n")
		.map((line) => `# ${line}`)
		.join("\n")}\n${body}`;
const sample = (operation: string) => {
	writeFileSync(join(configs("main"), "sample.txt"), SAMPLE);
	return operation;
};
const run = (...args: string[]) => inprocAsync(BASE, ["run", "main", ...args]);
const REVISION = "0123456789abcdef0123456789abcdef01234567";

// answers `history` and `links` with the foreign text; the output of each run
async function foreignAnswers(foreign: string) {
	const answers = {
		history: {
			present: true,
			changes: [{ id: REVISION, time: AT, path: "a.md", subject: foreign }],
			owners: [],
		},
		links: {
			commits: [
				{
					commit: REVISION,
					pulls: [{ number: 1, mergedAt: AT, title: foreign, closes: [] }],
				},
			],
		},
	};
	const outs: string[] = [];
	for (const [operation, args] of [
		["history", [REVISION, "a.md"]],
		["links", [REVISION]],
	] as const) {
		command(configs("main"), operation, `cat ${operation}.json`);
		writeFileSync(
			join(configs("main"), `${operation}.json`),
			JSON.stringify(answers[operation]),
		);
		const r = await run(operation, ...args);
		expect(r.code).toBe(0);
		outs.push(r.out);
	}
	return outs;
}

describe("a hostile sample through every line the journal prints about a command", () => {
	test("the stdout of file and files", async () => {
		command(configs("main"), "file", "cat sample.txt");
		command(configs("main"), "files", "cat sample.txt");
		sample("file");
		for (const r of [
			await run("file", REVISION, "a.md"),
			await run("files", REVISION),
		]) {
			expect(r.code).toBe(0);
			await expectSafe(r.out);
		}
	});

	test("the foreign text of a history and a links answer is cleaned inside the fence", async () => {
		const foreign = `${TOKEN} hidden\u200Bjoin ${MARKER} <!-- a note --> ![a](http://x/y.png)`;
		for (const out of await foreignAnswers(foreign)) {
			expect(out).toContain("REMOVED GITHUB SECRET");
			await expectSafe(out);
		}
	});

	test("a tab before a token in a subject or a title does not hide it from the secret rules", async () => {
		const npm = ["np", "m_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
		const foreign = `fix\t${npm}`;
		for (const out of await foreignAnswers(foreign)) {
			expect(out).not.toContain(npm);
			expect(out).toContain("REMOVED");
		}
	});

	test("the stderr of a failed command", async () => {
		command(configs("main"), "fetch", "cat sample.txt >&2\nexit 1");
		sample("fetch");
		const r = await run("fetch");
		expect(r.out).toStartWith("fetch failed reason=exit\n");
		await expectSafe(r.out);
	});

	test("the commands list, with the sample in the text of a command", async () => {
		command(configs("main"), "file", commented("true"));
		await expectSafe((await inprocAsync(BASE, ["commands", "main"])).out);
	});

	const NOT_JSON =
		"sync input rejected, cache untouched: stdin is not valid JSON";
	test.each([
		["fetch", [], "the output is not one line that holds a revision"],
		["identity", [], "the output is not one line that holds a login"],
		[
			"history",
			[REVISION, "a.md"],
			`history input rejected: not JSON\n\n${formText("history")}`,
		],
		[
			"links",
			[REVISION],
			`links input rejected: not JSON\n\n${formText("links")}`,
		],
		["issues", ["--author", ACTING], `${NOT_JSON}\n\n${formText("issues")}`],
		["pulls", ["--author", ACTING], `${NOT_JSON}\n\n${formText("pulls")}`],
		[
			"decider",
			["issue", "1"],
			`decider input rejected: not JSON\n\n${formText("decider")}`,
		],
	])(
		"the sample as the stdout of %s is refused as form, never echoed",
		async (operation, args, message) => {
			command(configs("main"), operation, commented("cat sample.txt"));
			sample(operation);
			const r = await run(operation, ...args);
			expect(r.code).toBe(4);
			expect(r.out).toBe(
				`${operation} failed reason=form\n~~~error\n${message}\n~~~\n`,
			);
			for (const line of SAMPLE.split("\n").filter((l) => l.length > 3))
				expect(r.out).not.toContain(line);
			await expectSafe(r.out);
		},
	);

	test("arguments outside a class never print, arguments inside come back cleaned", async () => {
		command(configs("main"), "files", `printf '%s\\n' "$@"`);
		command(configs("main"), "file", `printf '%s\\n' "$@" >&2\nexit 1`);
		for (const value of [SAMPLE, NEWLINED, `${MARKER}`]) {
			const r = await run("files", value);
			expect(r.out).toBe("files failed reason=argument\n~~~error\n~~~\n");
		}
		const echoed = await run("files", TOKEN);
		expect(echoed.out).toContain("REMOVED GITHUB SECRET");
		await expectSafe(echoed.out);
		const failed = await run("file", TOKEN, "a.md");
		expect(failed.out).toContain("REMOVED GITHUB SECRET");
		await expectSafe(failed.out);
	});

	test("the cache print after run issues and run pulls", async () => {
		const issues = {
			writers: [],
			issues: [
				{
					number: 1,
					state: "OPEN",
					createdAt: AT,
					author: { login: "reporter" },
					body: SAMPLE,
					comments: [
						{
							id: "IC_1",
							author: { login: NEWLINED },
							body: SAMPLE,
							createdAt: AT,
							approvedBy: [],
							rejectedBy: [],
						},
					],
				},
			],
		};
		const pulls = {
			writers: [],
			pulls: [
				{
					number: 2,
					author: ACTING,
					body: SAMPLE,
					closes: [],
					comments: [
						{
							id: NEWLINED,
							author: NEWLINED,
							createdAt: AT,
							body: SAMPLE,
							approvedBy: [],
							rejectedBy: [],
						},
					],
					changesRequested: [],
				},
			],
		};
		for (const [operation, form] of [
			["issues", issues],
			["pulls", pulls],
		] as const) {
			command(configs("main"), operation, `cat ${operation}.json`);
			writeFileSync(
				join(configs("main"), `${operation}.json`),
				JSON.stringify(form),
			);
			const r = await run(operation, "--author", ACTING);
			expect(r.code).toBe(0);
			await expectSafe(r.out);
		}
		const opened = db.open(dbFile);
		try {
			for (const [kind, n] of [
				["issue", 1],
				["pull", 2],
			] as const) {
				const printed = renderAll(
					(await printCached(opened, "main", kind, n)) ?? [],
				);
				expect(printed).toContain(`author=${JSON.stringify(NEWLINED)}`);
				await expectSafe(printed);
			}
		} finally {
			opened.close();
		}
	});
});

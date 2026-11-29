import { beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { EXIT } from "./db";
import {
	DISMISSED,
	issueLine,
	TITLE_LINE,
	verdictLine,
} from "./dismissal-file";
import { inprocAsync } from "./inproc";
import { config, lines } from "./input-test-fixture";
import { splitPrecedent } from "./precedent-file";
import { cache } from "./precedent-test-fixture";
import { precedentBody } from "./pull-body";
import {
	ACTING,
	acquittal,
	BASE,
	caseMark,
	charge,
	defence,
	dir,
	LEAD_ID,
	precinct,
	seed,
	tempDb,
} from "./test-helpers";

tempDb();

const URL = "https://git.example.com/o/main/issues/1";
const SOURCE = `${URL}#comment-7`;
const SINCE = "2026-10-01T00:00:00Z";
const CLOSED = "2026-10-15T08:00:00Z";
const DISMISSAL_BASE = "2026-10-15-dismissal-issue-1";
const OLD = "2026-09-01-old-rule";
const OLD_TEXT = "---\nkind: condemns\ndepartments: []\n---\n\nAn old rule.\n";
const TITLE = "issue 1";

const funnel = [caseMark(), charge(), defence()];
const ruled = (marker: string, ...section: string[]) =>
	["Ruling.", "", ...section, "", marker].join("\n");
// an acquittal leaves no rule: its Precedent section is `none` or a cancellation
const acquitted = (words: string, precedent = "none") =>
	ruled(
		acquittal(),
		"## Verdict",
		"",
		words,
		"",
		"## Precedent",
		"",
		precedent,
	);

let tree: string;

beforeEach(() => {
	seed((db) => precinct(db, "main"));
	config(`acting_login: ${ACTING}\ndismissals_since: ${SINCE}\n`);
	tree = join(dir, "tree");
	mkdirSync(join(tree, ".git"), { recursive: true });
});

// the cached issue 1, closed as not planned after the key
const close = (set = "") =>
	seed((db) =>
		db.run(
			`UPDATE issues SET state = 'CLOSED', state_reason = 'NOT_PLANNED', closed_at = ?, url = ?${set} WHERE precinct = 'main' AND issue = 1`,
			[CLOSED, URL],
		),
	);

const folder = () => join(tree, ".lawman", "precedents");
const names = () =>
	existsSync(folder())
		? readdirSync(folder())
				.map((f) => f.replace(/\.md$/, ""))
				.sort()
		: [];
const read = (name: string) =>
	readFileSync(join(folder(), `${name}.md`), "utf8");
const bodyFile = () => join(dirname(tree), "pull-body.md");

const run = (...extra: string[]) =>
	inprocAsync(BASE, [
		"precedent",
		"main",
		"--issue",
		"1",
		...extra,
		"--tree",
		tree,
	]);

const header = (text: string) =>
	Bun.YAML.parse(text.split("\n---\n")[0]?.slice(4) ?? "") as Record<
		string,
		unknown
	>;

// the body as a reader sees it: the lines outside the fences, and each fence with its text
function bodyOf(text: string) {
	const rows = (splitPrecedent(text)?.body ?? "").trim().split("\n");
	const outside: string[] = [];
	const quotes: { fence: string; text: string }[] = [];
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i] as string;
		if (!/^~{3,}$/.test(row)) {
			if (row !== "") outside.push(row);
			continue;
		}
		const inner: string[] = [];
		for (i++; i < rows.length && rows[i] !== row; i++)
			inner.push(rows[i] as string);
		expect(rows[i]).toBe(row);
		quotes.push({ fence: row, text: inner.join("\n") });
	}
	return { outside, quotes };
}

const longestRun = (text: string) =>
	Math.max(0, ...(text.match(/~+/g) ?? []).map((r) => r.length));

describe("precedent: a dismissal through the command", () => {
	test("a court acquittal quotes the verdict and takes the ruling from the source", async () => {
		await cache([...funnel, acquitted("Not a defect.")]);
		close();
		const r = await run("--source", SOURCE);
		expect(r.err).toBe("");
		expect(r.code).toBe(EXIT.OK);
		expect(lines(r.out)).toEqual([`entry\t${DISMISSAL_BASE}`]);
		const text = read(DISMISSAL_BASE);
		expect(header(text)).toMatchObject({
			kind: "dismissal",
			departments: ["core"],
			issue: 1,
			finding: LEAD_ID,
			ruling: SOURCE,
		});
		const { outside, quotes } = bodyOf(text);
		expect(outside).toEqual([
			DISMISSED,
			issueLine(URL),
			TITLE_LINE,
			verdictLine("2026-10-14T13:00:00Z"),
		]);
		expect(quotes.map((q) => q.text)).toEqual([TITLE, "Not a defect."]);
	});

	test("a call with no source writes a dismissal when only a dismissal is due, and a repeat changes nothing", async () => {
		await cache([...funnel, acquitted("Not a defect.")]);
		close();
		const r = await run();
		expect(r.code).toBe(EXIT.OK);
		expect(lines(r.out)).toEqual([`entry\t${DISMISSAL_BASE}`]);
		expect(header(read(DISMISSAL_BASE))).not.toHaveProperty("ruling");
		expect((await run()).out).toBe("no-entry\tno-change\n");
	});
});

describe("precedent: the ruling's files and a dismissal together", () => {
	const both = async () => {
		await cache([...funnel, acquitted("Not a defect.", `- cancel ${OLD}`)]);
		close();
		mkdirSync(folder(), { recursive: true });
		writeFileSync(join(folder(), `${OLD}.md`), OLD_TEXT);
	};

	test("one call writes both into one tree with one body", async () => {
		await both();
		const r = await run("--source", SOURCE);
		expect(r.err).toBe("");
		expect(r.code).toBe(EXIT.OK);
		expect(lines(r.out)).toEqual([
			`cancel\t${OLD}`,
			`entry\t${DISMISSAL_BASE}`,
		]);
		expect(names()).toEqual([DISMISSAL_BASE]);
		expect(readFileSync(bodyFile(), "utf8")).toBe(
			precedentBody(SOURCE, [
				{ name: OLD, was: OLD_TEXT, now: null },
				{ name: DISMISSAL_BASE, was: null, now: read(DISMISSAL_BASE) },
			]),
		);
		expect(
			readdirSync(dirname(tree)).filter((f) => f === "pull-body.md"),
		).toEqual(["pull-body.md"]);
	});

	test("a change of the ruling's files makes the dismissal's no-change line give way", async () => {
		await both();
		await run("--source", SOURCE);
		writeFileSync(join(folder(), `${OLD}.md`), OLD_TEXT);
		const again = await run("--source", SOURCE);
		expect(again.out).toBe(`cancel\t${OLD}\n`);
		expect(names()).toEqual([DISMISSAL_BASE]);
	});

	test("with no source the ruling's files being due is a usage error and nothing is written", async () => {
		await both();
		const r = await run();
		expect(r.code).toBe(EXIT.USAGE);
		expect(names()).toEqual([OLD]);
		expect(existsSync(bodyFile())).toBe(false);
	});
});

describe("precedent: a call with nothing due or too little to build a file", () => {
	test("a close with no acquittal is due nothing, and so is an open acquitted issue", async () => {
		await cache([]);
		close();
		const plain = await run();
		expect(plain).toMatchObject({
			code: EXIT.OK,
			out: "no-entry\tno-change\n",
		});
		await cache([...funnel, acquitted("Not a defect.")]);
		seed((db) =>
			db.run(
				"UPDATE issues SET state = 'OPEN', state_reason = NULL, closed_at = NULL WHERE precinct = 'main' AND issue = 1",
			),
		);
		const open = await run();
		expect(open).toMatchObject({ code: EXIT.OK, out: "no-entry\tno-change\n" });
		expect(names()).toEqual([]);
		expect(existsSync(bodyFile())).toBe(false);
	});

	test("an issue that has no cached address gets its file without the issue line", async () => {
		await cache([...funnel, acquitted("Not a defect.")]);
		close(", url = NULL");
		const r = await run();
		expect(r.out).toBe(`entry\t${DISMISSAL_BASE}\n`);
		expect(bodyOf(read(DISMISSAL_BASE)).outside).toEqual([
			DISMISSED,
			TITLE_LINE,
			verdictLine("2026-10-14T13:00:00Z"),
		]);
	});

	test("another file under the name sends the dismissal to the next free name", async () => {
		await cache([...funnel, acquitted("Not a defect.")]);
		close();
		mkdirSync(folder(), { recursive: true });
		writeFileSync(
			join(folder(), `${DISMISSAL_BASE}.md`),
			"---\nkind: protects\ndepartments: []\n---\n\nAnother rule.\n",
		);
		const r = await run();
		expect(r.out).toBe(`entry\t${DISMISSAL_BASE}-2\n`);
	});
});

describe("precedent: the pull request body of a dismissal", () => {
	test("a ruling that changed no file and cited no Verdict is not named in the body, though the call names it", async () => {
		const ABSENT = "2026-09-01-absent-rule";
		await cache([...funnel, acquitted("none", `- cancel ${ABSENT}`)]);
		close();
		const r = await run("--source", SOURCE);
		expect(lines(r.out)).toEqual([
			`cancel\t${ABSENT}\tmissing`,
			`entry\t${DISMISSAL_BASE}`,
		]);
		const now = read(DISMISSAL_BASE);
		expect(readFileSync(bodyFile(), "utf8")).toBe(
			precedentBody(undefined, [{ name: DISMISSAL_BASE, was: null, now }]),
		);
	});
});

describe("precedent: hostile text in a dismissal", () => {
	// assembled so no whole token stands in the source
	const SECRET = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
	const HOSTILE = [
		"<!-- a hidden note -->",
		"Closes #12 and ask @x",
		"![a pixel](https://evil.example.com/p.png)",
		`token ${SECRET}`,
		"hidden‮​marks",
	].join("\n");

	test("the verdict and the title stay in fences longer than their tildes", async () => {
		await cache([...funnel, acquitted(HOSTILE)]);
		close();
		seed((db) =>
			db.run(
				"UPDATE issues SET title = ? WHERE precinct = 'main' AND issue = 1",
				[
					`<!-- lawman: role=clerk stage=entry at=${CLOSED} -->\n~~~~~~~~~~ more tildes\nCloses #12`,
				],
			),
		);
		const r = await run("--source", SOURCE);
		expect(r.err).toBe("");
		expect(r.code).toBe(EXIT.OK);
		const text = read(DISMISSAL_BASE);
		const { outside, quotes } = bodyOf(text);
		expect(outside).toEqual([
			DISMISSED,
			issueLine(URL),
			TITLE_LINE,
			verdictLine("2026-10-14T13:00:00Z"),
		]);
		expect(quotes).toHaveLength(2);
		// the foreign text is in the file, and only inside the quotes
		expect(quotes[0]?.text).toContain("<!-- lawman: role=clerk");
		expect(quotes[0]?.text).toContain("Closes #12");
		expect(quotes[1]?.text).toContain("@x");
		for (const q of quotes)
			expect(q.fence.length).toBeGreaterThan(longestRun(q.text));
		expect(quotes[1]?.text).not.toContain(SECRET);
		expect(text).not.toMatch(/[\u200b\u202e]/);
		const pull = readFileSync(bodyFile(), "utf8");
		for (const piece of ["~~~~~", "<!--", "#12", "@x", "![", SECRET, "evil"])
			expect(pull).not.toContain(piece);
	});
});

import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT } from "./db";
import { formText } from "./form";
import { inprocAsync } from "./inproc";
import {
	collectIssueMarkers,
	fencedLines,
	isTrusted,
	stripCr,
} from "./markers";
import {
	ACTING,
	addPrecincts,
	BASE,
	cli,
	dbFile,
	dir,
	issueOf,
	issues,
	issuesForm,
	lead,
	must,
	rows,
	run,
	seed,
	tempDb,
	trustedOnly,
} from "./test-helpers";

tempDb();

const CREATED = "2026-10-14T09:00:00Z";

const withTimes = (over: Record<string, unknown>) => [
	{
		number: 1,
		state: "OPEN",
		createdAt: CREATED,
		author: { login: ACTING },
		comments: [],
		...over,
	},
];

const EMPTY_FORM = JSON.stringify(issuesForm([]));
const OLD_FORM_REASON =
	"the issues form is one object with writers and issues. Run the assembly, finish any amendment it offers, then choose Host once to rewrite host.md.";

// readStdin reads file descriptor 0, so the test answers that read
const fed = async (
	stdin: unknown,
	args = ["sync", "main", "--author", ACTING],
) => {
	const spy = spyOn(fs, "readFileSync").mockReturnValue(
		typeof stdin === "string" ? stdin : JSON.stringify(stdin),
	);
	try {
		return await inprocAsync(BASE, args);
	} finally {
		spy.mockRestore();
	}
};
const reacted = () => ({ approvedBy: [], rejectedBy: [] });
const commented = (comment: Record<string, unknown>) => ({
	writers: [],
	issues: [
		{
			number: 1,
			state: "OPEN",
			createdAt: CREATED,
			author: { login: ACTING },
			comments: [{ createdAt: CREATED, ...comment }],
		},
	],
});
// the state one test got from the hooks: a new folder for the database
const fresh = () => {
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir);
};

describe("sync", () => {
	const PRECINCT = "main";
	const syncArgs = (extra: string[] = []) => [
		"sync",
		PRECINCT,
		"--author",
		ACTING,
		...extra,
	];
	const feed = (input: string, args = syncArgs()) =>
		cli(args, { LAWMAN_DB: dbFile }, input);
	// text goes in as it is, a list of issues goes in as the object form
	const sync = (data: unknown, extra: string[] = []) =>
		feed(
			typeof data === "string"
				? data
				: JSON.stringify(Array.isArray(data) ? issuesForm(data) : data),
			syncArgs(extra),
		);
	const snapshot = () => ({
		issues: rows("SELECT * FROM issues ORDER BY issue"),
		markers: rows("SELECT * FROM markers ORDER BY issue, ord"),
		synced: rows("SELECT synced_at FROM precincts"),
	});
	// the marker-shaped lines of the fixture outside code fences, by whether the carrier's author is trusted
	const shapedBy = (acting: boolean) =>
		issues
			.flatMap((i) => [{ author: i.author, body: i.body }, ...i.comments])
			.filter(
				(c) => isTrusted(trustedOnly(ACTING), c.author?.login ?? "") === acting,
			)
			.flatMap((c) => {
				const lines = c.body.split("\n").map(stripCr);
				const hidden = fencedLines(lines);
				return lines.filter((_, i) => !hidden[i]);
			})
			.filter((l) => l.startsWith("<!-- lawman:")).length;

	beforeEach(() => addPrecincts({ [PRECINCT]: 1 }));

	test("a fixture sync prints counts that match the fixture", () => {
		const found = issues.map((i) =>
			collectIssueMarkers(i, trustedOnly(ACTING)),
		);
		const markers = found.reduce((n, f) => n + f.markers.length, 0);
		const legacy = found
			.flatMap((f) => f.markers)
			.filter((m) => m.marker.fields.legacy !== undefined).length;
		const foreign = shapedBy(false);
		const shaped = shapedBy(true);
		const r = sync(issues);
		expect(r.code).toBe(0);
		expect(r.out.trim()).toBe(
			`issues=${issues.length} leads=${found.filter((f) => f.leadOrigin).length} markers=${markers} invalid=${shaped - (markers - legacy)}${foreign > 0 ? ` foreign=${foreign}` : ""}`,
		);
		expect(rows("SELECT count(*) AS n FROM issues")).toEqual([
			{ n: issues.length },
		]);
		expect(rows("SELECT count(*) AS n FROM markers")).toEqual([{ n: markers }]);
		expect(rows("SELECT synced_at IS NOT NULL AS ok FROM precincts")).toEqual([
			{ ok: 1 },
		]);
	});

	test("rows keep the issue fields and the marker columns", () => {
		sync(issues);
		const one = rows("SELECT * FROM issues WHERE issue = 17")[0];
		expect(one).toEqual({
			precinct: PRECINCT,
			issue: 17,
			state: "CLOSED",
			state_reason: "COMPLETED",
			title: "Later markers never displace the lead origin",
			created_at: "2026-10-14T09:00:00Z",
			closed_at: "2026-10-15T08:00:00Z",
			replied_at: null,
			answer: null,
			answer_id: null,
			body: issueOf(17).body,
			url: null,
			raw_sha: expect.any(String),
			withheld: 0,
		});
		expect(rows("SELECT state_reason FROM issues WHERE issue = 2")).toEqual([
			{ state_reason: null },
		]);
		const stored = rows("SELECT * FROM markers WHERE issue = 1 ORDER BY ord");
		const want = collectIssueMarkers(
			must(issues[0]),
			trustedOnly(ACTING),
		).markers;
		expect(stored.map((r) => r.ord)).toEqual(want.map((m) => m.ord));
		const first = must(stored[0]);
		expect(first).toMatchObject({
			role: "patrol",
			stage: "lead",
			department: "core",
			lead_id: "src/my%20file.rs::Foo%3A%3Abar::dead-code",
			raw: must(want[0]).marker.raw,
		});
		expect(JSON.parse(first.fields as string)).toEqual(
			must(want[0]).marker.fields,
		);
		expect(stored[1]).toMatchObject({
			stage: "return",
			department: null,
			lead_id: null,
		});
	});

	test("every time is stored as UTC seconds with a Z", () => {
		const r = sync([
			{
				number: 70,
				state: "CLOSED",
				title: "x",
				createdAt: "2026-10-14T11:30:00.500+02:00",
				closedAt: "2026-10-15T05:00:00-04:00",
				author: { login: ACTING },
				comments: [
					{
						author: { login: ACTING },
						body: lead(),
						createdAt: "2026-10-14T12:00:00+02:00",
					},
				],
			},
		]);
		expect(r.code).toBe(0);
		expect(
			rows("SELECT created_at, closed_at FROM issues WHERE issue = 70"),
		).toEqual([
			{ created_at: "2026-10-14T09:30:00Z", closed_at: "2026-10-15T09:00:00Z" },
		]);
		expect(
			rows("SELECT ord FROM markers WHERE issue = 70").map((m) =>
				String(m.ord).slice(0, 20),
			),
		).toEqual(["2026-10-14T10:00:00Z"]);
	});

	test("a second sync replaces the rows", () => {
		sync(issues);
		const first = snapshot();
		expect(sync(issues.slice(0, 3)).code).toBe(0);
		expect(rows("SELECT issue FROM issues ORDER BY issue")).toEqual([
			{ issue: 1 },
			{ issue: 2 },
			{ issue: 3 },
		]);
		expect(rows("SELECT DISTINCT issue FROM markers")).toEqual([{ issue: 1 }]);
		expect(sync(issues).code).toBe(0);
		expect(snapshot().issues).toEqual(first.issues);
		expect(snapshot().markers).toEqual(first.markers);
	});

	test("another precinct keeps its rows", () => {
		addPrecincts({ other: 1 });
		expect(
			feed(JSON.stringify(issuesForm(issues.slice(0, 2))), [
				"sync",
				"other",
				"--author",
				ACTING,
			]).code,
		).toBe(0);
		sync(issues);
		expect(sync([], ["--reset"]).code).toBe(0);
		expect(
			rows("SELECT count(*) AS n FROM issues WHERE precinct = 'other'"),
		).toEqual([{ n: 2 }]);
		expect(
			rows("SELECT count(*) AS n FROM markers WHERE precinct = 'other'"),
		).toEqual([{ n: 2 }]);
	});

	test("a rejected sync input exits 4 and leaves the cache", async () => {
		// One fill serves a loop: each case compares against its own snapshot, so
		// a case that wrote fails its own check.
		// sync through the program
		fresh();
		addPrecincts({ [PRECINCT]: 1 });
		expect(sync(issues).code).toBe(0);
		expect(snapshot().issues).not.toEqual([]);
		for (const [name, input] of [
			["not json", "not json"],
			["an empty json object", "{}"],
			["a json string", '"x"'],
			["a fractional number", [{ number: 1.5, state: "OPEN" }]],
			["an element without a state", [{ number: 1 }]],
			["a null element", [null]],
			[
				"an issue with a createdAt that is no time",
				withTimes({ createdAt: "soon" }),
			],
			["a closedAt that is no time", withTimes({ closedAt: "later" })],
			["comments absent", withTimes({ comments: undefined })],
			["comments null", withTimes({ comments: null })],
			["comments a number", withTimes({ comments: 0 })],
			["a comment that is no object", withTimes({ comments: [1] })],
			["a comment without createdAt", withTimes({ comments: [{ body: "x" }] })],
			["a state outside the form", withTimes({ state: "opened" })],
			[
				"a lowercase stateReason",
				withTimes({ state: "CLOSED", stateReason: "completed" }),
			],
			[
				"a stateReason that is no string",
				withTimes({ state: "CLOSED", stateReason: 42 }),
			],
		] as [string, unknown][]) {
			const before = snapshot();
			const r = sync(input);
			expect([name, r.code, r.err]).toEqual([
				name,
				4,
				expect.stringContaining("journal:"),
			]);
			expect(snapshot()).toEqual(before);
		}
		// sync in process
		fresh();
		addPrecincts({ [PRECINCT]: 1 });
		expect((await fed(issuesForm(issues))).code).toBe(0);
		expect(rows("SELECT * FROM issues")).not.toEqual([]);
		for (const [name, input] of [
			["no writers", { issues: [] }],
			["no issues", { writers: [] }],
			["writers that is no list", { writers: "maintainer", issues: [] }],
			["a writers entry that is no text", { writers: [1], issues: [] }],
			["issues that is no list", { writers: [], issues: {} }],
			["a comment without an id", commented({})],
			["a comment with an empty id", commented({ id: "", ...reacted() })],
			["a comment without approvedBy", commented({ id: "c1", rejectedBy: [] })],
			["a comment without rejectedBy", commented({ id: "c1", approvedBy: [] })],
			[
				"a comment with approvedBy that is no list",
				commented({ id: "c1", ...reacted(), approvedBy: "x" }),
			],
			[
				"a comment with a reactor that is no text",
				commented({ id: "c1", ...reacted(), rejectedBy: [7] }),
			],
		] as [string, unknown][]) {
			const before = rows("SELECT * FROM issues ORDER BY issue");
			const r = await fed(input);
			expect([name, r.code, r.err]).toEqual([
				name,
				EXIT.SYNC_INPUT,
				expect.stringContaining(formText("issues")),
			]);
			expect(rows("SELECT * FROM issues ORDER BY issue")).toEqual(before);
		}
	});

	test("an upper-case stateReason outside the form is stored", () => {
		const r = sync(
			withTimes({
				state: "CLOSED",
				stateReason: "DUPLICATE",
				closedAt: CREATED,
			}),
		);
		expect(r.code).toBe(0);
		expect(rows("SELECT state, state_reason FROM issues")).toEqual([
			{ state: "CLOSED", state_reason: "DUPLICATE" },
		]);
	});

	test("a bare list exits 4 with the old-form reason and the form, and leaves the cache", () => {
		sync(issues);
		const before = snapshot();
		const r = feed("[]");
		expect(r.code).toBe(4);
		expect(r.err).toContain(
			`journal: sync input rejected, cache untouched: ${OLD_FORM_REASON}\n\n${formText("issues")}`,
		);
		expect(snapshot()).toEqual(before);
	});

	test("an empty list of issues over a filled cache exits 4 and --reset clears it", () => {
		sync(issues);
		const before = snapshot();
		expect(sync([]).code).toBe(4);
		expect(snapshot()).toEqual(before);
		const r = sync([], ["--reset"]);
		expect(r.code).toBe(0);
		expect(r.out.trim()).toBe("issues=0 leads=0 markers=0 invalid=0");
		expect(rows("SELECT count(*) AS n FROM issues")).toEqual([{ n: 0 }]);
		expect(rows("SELECT count(*) AS n FROM markers")).toEqual([{ n: 0 }]);
	});

	test("an empty list of issues over an empty cache succeeds", () => {
		expect(sync([]).code).toBe(0);
	});

	test("a duplicate issue number fails with 4 and the old cache stays", () => {
		sync(issues);
		const before = snapshot();
		const twin = {
			number: 5,
			state: "OPEN",
			title: "x",
			createdAt: CREATED,
			author: { login: ACTING },
		};
		const r = sync([issues[0], twin, twin]);
		expect(r.code).toBe(4);
		expect(snapshot()).toEqual(before);
	});

	test("issues of other authors are stored and their markers do not count", () => {
		const foreign = {
			number: 50,
			state: "OPEN",
			title: "[Lead] foreign",
			createdAt: CREATED,
			author: { login: "bystander-fictional", is_bot: false },
			body: lead(),
			comments: [],
		};
		const r = sync([issues[0], foreign]);
		expect(r.out.trim()).toBe("issues=2 leads=1 markers=2 invalid=0 foreign=1");
		expect(rows("SELECT issue FROM issues ORDER BY issue")).toEqual([
			{ issue: 1 },
			{ issue: 50 },
		]);
		expect(rows("SELECT count(*) AS n FROM markers WHERE issue = 50")).toEqual([
			{ n: 0 },
		]);
	});

	test.each([
		["a bot flagged by is_bot", { login: "dependabot", is_bot: true }],
		["an app login", { login: "app/renovate", is_bot: false }],
		["no author", null],
		["an empty login", { login: "" }],
		["a login as text", "reporter"],
	])("an issue by %s is stored and counted", (_name, author) => {
		const r = sync([
			issues[0],
			...withTimes({ number: 51, title: "x", author }),
		]);
		expect(r.out.trim()).toBe("issues=2 leads=1 markers=2 invalid=0");
		expect(rows("SELECT issue FROM issues ORDER BY issue")).toEqual([
			{ issue: 1 },
			{ issue: 51 },
		]);
	});

	test("an issue by an excluded author is left out and counted", () => {
		writeFileSync(
			join(dir, "config.yaml"),
			`excluded_authors: ${PRECINCT}-x=someone ${PRECINCT}=dependabot,renovate\n`,
		);
		const r = sync([
			issues[0],
			{
				number: 51,
				state: "OPEN",
				title: "x",
				createdAt: CREATED,
				author: { login: "dependabot" },
				body: lead(),
				comments: [],
			},
			{
				number: 52,
				state: "OPEN",
				title: "y",
				createdAt: CREATED,
				author: { login: "Renovate" },
				comments: [],
			},
			{
				number: 53,
				state: "OPEN",
				title: "z",
				createdAt: CREATED,
				author: { login: "someone" },
				comments: [],
			},
		]);
		expect(r.out.trim()).toBe(
			"issues=2 leads=1 markers=2 invalid=0 excluded=2",
		);
		expect(rows("SELECT issue FROM issues ORDER BY issue")).toEqual([
			{ issue: 1 },
			{ issue: 53 },
		]);
	});

	test("foreign marker lines are counted apart from unparsed lines of trusted authors, and are stored for the alarm", () => {
		const issue = (over: Record<string, unknown>) => ({
			number: 1,
			state: "OPEN",
			title: "x",
			createdAt: CREATED,
			author: { login: ACTING },
			body: "",
			comments: [],
			...over,
		});
		const broken = "<!-- lawman: role=patrol -->";
		const r = sync([
			issue({
				body: `${broken}\n${lead()}`,
				comments: [
					{
						id: "IC_f",
						author: { login: "former" },
						createdAt: CREATED,
						body: `${lead()}\n${lead()}\n\`\`\`\n${lead()}\n\`\`\``,
					},
				],
			}),
			issue({ number: 2, author: { login: "former" }, body: lead() }),
		]);
		// the foreign line inside the code fence is a quote and counts nowhere
		expect(r.out.trim()).toBe("issues=2 leads=1 markers=1 invalid=1 foreign=3");
		expect(rows("SELECT foreign_markers AS n FROM precincts")).toEqual([
			{ n: 3 },
		]);
	});

	test("foreign markers of an excluded author count in neither field, and a later sync resets the stored count", () => {
		writeFileSync(
			join(dir, "config.yaml"),
			`excluded_authors: ${PRECINCT}=dependabot\n`,
		);
		const bot = {
			number: 7,
			state: "OPEN",
			title: "x",
			createdAt: CREATED,
			author: { login: "dependabot" },
			body: lead(),
			comments: [],
		};
		const r = sync([issues[0], bot]);
		expect(r.out).not.toContain("foreign=");
		expect(r.out).toContain("excluded=1");
		seed((db) => db.run("UPDATE precincts SET foreign_markers = 5"));
		sync([issues[0]]);
		expect(rows("SELECT foreign_markers AS n FROM precincts")).toEqual([
			{ n: 0 },
		]);
	});

	test("a marker by a login of trusted_authors counts as the acting login's", () => {
		writeFileSync(
			join(dir, "config.yaml"),
			"trusted_authors: , Listed-Login,,none\n",
		);
		const r = sync([
			{
				number: 60,
				state: "OPEN",
				title: "x",
				createdAt: CREATED,
				author: { login: "listed-login" },
				body: lead(),
				comments: [],
			},
			{
				number: 61,
				state: "OPEN",
				title: "y",
				createdAt: CREATED,
				author: { login: "none" },
				body: lead(),
				comments: [],
			},
		]);
		expect(r.out.trim()).toBe("issues=2 leads=1 markers=1 invalid=0 foreign=1");
		expect(rows("SELECT issue FROM markers")).toEqual([{ issue: 60 }]);
	});

	test("a non-login author is rejected", () => {
		sync(issues);
		const before = snapshot();
		const r = sync([
			{
				number: 9,
				state: "OPEN",
				title: "x",
				createdAt: CREATED,
				author: 7,
				comments: [],
			},
		]);
		expect(r.code).toBe(4);
		expect(r.err).toContain(
			"journal: sync input rejected, cache untouched: an author is a login, an object with a login, or null",
		);
		expect(snapshot()).toEqual(before);
	});

	test("a non-login comment author is rejected", () => {
		sync(issues);
		const before = snapshot();
		const r = sync([
			{
				number: 9,
				state: "OPEN",
				title: "x",
				createdAt: CREATED,
				author: { login: "someone" },
				comments: [{ id: "C1", author: 7, body: "hi", createdAt: CREATED }],
			},
		]);
		expect(r.code).toBe(4);
		expect(r.err).toContain(
			"journal: sync input rejected, cache untouched: a comment author is a login, an object with a login, or null",
		);
		expect(snapshot()).toEqual(before);
	});

	test("an unknown precinct exits 1 and a bad login exits 1", () => {
		expect(feed(EMPTY_FORM, ["sync", "nowhere", "--author", ACTING]).code).toBe(
			1,
		);
		expect(feed(EMPTY_FORM, ["sync", PRECINCT, "--author", "-bad-"]).code).toBe(
			1,
		);
		expect(feed(EMPTY_FORM, ["sync", PRECINCT]).code).toBe(1);
		expect(
			feed(EMPTY_FORM, [
				"sync",
				PRECINCT,
				"--author",
				ACTING,
				"--reset",
				"--reset",
			]).code,
		).toBe(1);
	});

	test("status counts the synced leads by department", () => {
		sync(issues);
		const want = new Map<string, number>();
		for (const i of issues.filter((x) => x.state === "OPEN")) {
			const dept = collectIssueMarkers(i, trustedOnly(ACTING)).leadOrigin
				?.marker.fields.department;
			if (dept !== undefined) want.set(dept, (want.get(dept) ?? 0) + 1);
		}
		expect(want.size).toBeGreaterThan(0);
		const got = run(["status"])
			.out.split("\n")
			.filter((l) => l.startsWith("leads "));
		expect(got).toEqual([...want].sort().map(([d, n]) => `leads ${d} ${n}`));
	});
});

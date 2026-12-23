import type { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WITHHELD } from "./clean-run";
import { inprocAsync } from "./inproc";
import { render } from "./input-parts";
import { config } from "./input-test-fixture";
import { parseMarker } from "./markers";
import {
	command,
	configs,
	RECORDS,
	recording,
} from "./operations-test-fixture";
import { type RelationsRequest, relationsOf } from "./relations";
import { BASE, dbFile, lead, mark, SHA, seed, tempEnvDb } from "./test-helpers";

tempEnvDb();

const REF = "1".repeat(40);
const TIP = "2".repeat(40);
const id = (c: string) => c.repeat(40);
const [A, B, C, D, E, F, H] = ["a", "b", "c", "d", "e", "f", "9"].map(id) as [
	string,
	string,
	string,
	string,
	string,
	string,
	string,
];
const [X1, X2, X3] = ["7", "6", "8"].map(id) as [string, string, string];
const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}T09:00:00Z`;
const SYNCED = day(20);
const MARKER_AT = "2026-10-14T09:30:00Z";

const pad = (n: number) => String(n).padStart(6, "0");

function putMarker(
	db: Database,
	issue: number,
	at: string,
	rank: number,
	text: string,
	raw: string,
) {
	const m = parseMarker(raw);
	if (m === null) throw new Error(`not a marker: ${raw}`);
	const isLead = m.stage === "lead";
	db.run(
		"INSERT INTO markers (precinct, issue, ord, role, stage, department, lead_id, fields, raw) VALUES ('main', ?, ?, ?, ?, ?, ?, ?, ?)",
		[
			issue,
			`${at}|${pad(rank)}|${pad(text.split("\n").length)}`,
			m.role,
			m.stage,
			isLead ? (m.fields.department ?? null) : null,
			isLead ? (m.fields.id ?? null) : null,
			JSON.stringify(m.fields),
			raw,
		],
	);
}

type Comment = {
	at: string;
	body?: string;
	marker?: string;
	// the cleaning withheld the text, so the cache holds the notice in its place
	withheld?: boolean;
};
type IssueSpec = {
	state?: string;
	title?: string;
	body?: string;
	// the lead id; the lead stands in the body unless a comment carries it
	lead?: string;
	// the cleaning withheld the body, so the cache holds the notice in its place
	withheld?: boolean;
	comments?: Comment[];
};
const joined = (...parts: (string | undefined)[]) =>
	parts.filter((p) => p !== undefined && p !== "").join("\n");

function addIssue(db: Database, n: number, o: IssueSpec = {}) {
	const raw = o.lead === undefined ? undefined : lead("", o.lead);
	const inBody = (o.comments ?? []).every((c) => c.marker !== raw);
	const body = joined(o.body, inBody ? raw : undefined);
	db.run(
		"INSERT INTO issues (precinct, issue, state, title, created_at, body, withheld) VALUES ('main', ?, ?, ?, ?, ?, ?)",
		[
			n,
			o.state ?? "OPEN",
			o.title ?? `issue ${n}`,
			day(1),
			o.withheld ? WITHHELD : body,
			Number(o.withheld ?? false),
		],
	);
	if (raw !== undefined && inBody) putMarker(db, n, day(1), 0, body, raw);
	(o.comments ?? []).forEach((c, i) => {
		const text = joined(c.body, c.marker);
		db.run(
			"INSERT INTO comments (precinct, kind, number, id, at, body, url, withheld) VALUES ('main', 'issue', ?, ?, ?, ?, ?, ?)",
			[
				n,
				`IC_${n}_${i}`,
				c.at,
				c.withheld ? WITHHELD : text,
				`https://host.test/${n}#c${i}`,
				Number(c.withheld ?? false),
			],
		);
		if (c.marker !== undefined) putMarker(db, n, c.at, i + 1, text, c.marker);
	});
}

const withPaths = (paths: string) =>
	mark("investigation", "case", ` sha=${SHA} paths=${paths}`);

type PullSpec = {
	issues?: number[];
	files?: string[] | null;
	trusted?: boolean;
	specPaths?: string[];
	comments?: number;
};
function addPull(db: Database, number: number, o: PullSpec = {}) {
	db.run(
		"INSERT INTO pulls (precinct, number, issues, spec, work, spec_id, traced, body, files, trusted, spec_paths) VALUES ('main', ?, ?, 'none', 'todo', '-', 0, '', ?, ?, ?)",
		[
			number,
			(o.issues ?? []).join(","),
			o.files === undefined || o.files === null
				? null
				: JSON.stringify(o.files),
			Number(o.trusted ?? true),
			JSON.stringify(o.specPaths ?? []),
		],
	);
	for (let i = 0; i < (o.comments ?? 0); i++)
		db.run(
			"INSERT INTO comments (precinct, kind, number, id, at, body) VALUES ('main', 'pull', ?, ?, ?, '')",
			[number, `PC_${number}_${i}`, day(2)],
		);
}

const syncedAt = (issues: string | null, pulls: string | null) =>
	seed((db) =>
		db.run(
			"UPDATE precincts SET synced_at = ?, pulls_synced_at = ? WHERE name = 'main'",
			[issues, pulls],
		),
	);

const change = (
	commit: string,
	time: string,
	path: string,
	subject: string,
) => ({
	id: commit,
	time,
	path,
	subject,
});
const history = (
	changes: ReturnType<typeof change>[],
	owners: [string, number, number][] = [],
	present = true,
) => ({
	present,
	changes,
	owners: owners.map(([owner, from, to]) => ({ id: owner, from, to })),
});

// the history command answers with the file for the revision and path; a pair without a file fails
function histories(answers: Record<string, unknown>) {
	const place = configs("main");
	command(
		place,
		"history",
		recording(`cat "history-$1-$(printf %s "$2" | tr / _)"`),
	);
	for (const [key, answer] of Object.entries(answers)) {
		const [revision = "", path = ""] = key.split(" ");
		writeFileSync(
			join(place, `history-${revision}-${path.replaceAll("/", "_")}`),
			JSON.stringify(answer),
		);
	}
}
const pullOf = (number: number, title: string, closes: number[] = []) => ({
	number,
	mergedAt: day(10 + number),
	title,
	closes,
});
// the links command answers for each asked commit that has a file, as the host would
function links(answers: Record<string, unknown[]>) {
	const place = configs("main");
	command(
		place,
		"links",
		recording(
			[
				`printf '{"commits":['`,
				"sep=",
				'for c in "$@"; do',
				'  if [ -f "links-$c" ]; then printf \'%s\' "$sep"; cat "links-$c"; sep=,; fi',
				"done",
				`printf ']}'`,
			].join("\n"),
		),
	);
	for (const [commit, pulls] of Object.entries(answers))
		writeFileSync(
			join(place, `links-${commit}`),
			JSON.stringify({ commit, pulls }),
		);
}
const starts = (operation: string) =>
	readFileSync(join(configs("main"), RECORDS), "utf8")
		.split("\n")
		.filter((l) => l.endsWith(`/${operation}`)).length;

const ask = (over: Partial<RelationsRequest> = {}) =>
	relationsOf({
		precinct: "main",
		work: { kind: "issue", number: 1 },
		ref: REF,
		tip: REF,
		paths: [],
		rulings: true,
		fold: true,
		synced: { issues: true, pulls: true },
		...over,
	});
const group = (r: { lines: string[] }, kind: string) =>
	r.lines.filter((l) => l.startsWith(`${kind} `));

// the work: issue 1 with its lead on src/a.ts, whose name was src/old.ts before a rename
const workIssue = (db: Database, extra: IssueSpec = {}) =>
	addIssue(db, 1, { lead: "src/a.ts::f::dead-code", ...extra });
const NAMES_OF_A = history(
	[
		change(A, day(3), "src/a.ts", "Move"),
		change(B, day(1), "src/old.ts", "Add"),
	],
	[
		[A, 1, 3],
		[B, 4, 9],
	],
);
const OLD_A = history([change(A, day(8), "src/a.ts", "Old")], [[A, 1, 3]]);
// the history of src/a.ts as read whole from caches synced at this entry
const readWhole = () => {
	histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
	syncedAt(SYNCED, SYNCED);
};
const oneCaseAndPull = (r: { lines: string[] }) => {
	expect(group(r, "case")).toHaveLength(1);
	expect(group(r, "pull")).toHaveLength(1);
};

describe("the paths of the work", () => {
	test("the lead path, the paths= of each role and the given paths, each with its names and presence", async () => {
		seed((db) =>
			workIssue(db, {
				comments: [{ at: day(2), marker: withPaths("src/b.ts+src/a.ts") }],
			}),
		);
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${REF} src/b.ts`]: history([change(C, day(1), "src/b.ts", "Add")]),
			[`${REF} src/x.ts`]: history([], [], false),
		});
		const r = await ask({ paths: ["src/x.ts", "src/b.ts"] });
		expect(r.head).toBe(`relations work=issue 1 ref=${REF} tip=${REF}`);
		expect(group(r, "path")).toEqual([
			"path src/a.ts names=src/a.ts,src/old.ts present=yes",
			"path src/b.ts names=src/b.ts present=yes",
			"path src/x.ts names=src/x.ts present=no",
		]);
	});

	test("a newer marker of a role without paths= withdraws the list of its older marker", async () => {
		seed((db) =>
			workIssue(db, {
				comments: [
					{ at: day(2), marker: withPaths("src/b.ts") },
					{ at: day(3), marker: mark("investigation", "case", ` sha=${SHA}`) },
					{
						at: day(4),
						marker: mark("prosecutor", "charge", ` sha=${SHA} paths=src/c.ts`),
					},
				],
			}),
		);
		histories({});
		const r = await ask();
		expect(group(r, "path").map((l) => l.split(" ")[1])).toEqual([
			"src/a.ts",
			"src/c.ts",
		]);
	});

	test("a pull request takes the paths of its source cases, its spec and its own files", async () => {
		seed((db) => {
			workIssue(db, {
				comments: [{ at: day(2), marker: withPaths("src/b.ts") }],
			});
			addPull(db, 9, {
				issues: [1],
				files: ["src/f.ts"],
				specPaths: ["src/s.ts"],
			});
		});
		histories({});
		const r = await ask({ work: { kind: "pull", number: 9 } });
		expect(r.head).toBe(`relations work=pull 9 ref=${REF} tip=${REF}`);
		expect(group(r, "path").map((l) => l.split(" ")[1])).toEqual([
			"src/a.ts",
			"src/b.ts",
			"src/f.ts",
			"src/s.ts",
		]);
	});

	test("a path `.` of a lead or of a marker is no path of the work and joins no case", async () => {
		seed((db) => {
			addIssue(db, 1, {
				lead: ".::a::text-residue",
				comments: [{ at: day(2), marker: withPaths(".+src/b.ts") }],
			});
			addIssue(db, 2, {
				lead: ".::a::text-residue",
				comments: [{ at: day(2), marker: withPaths(".") }],
			});
		});
		histories({});
		const r = await ask();
		expect(group(r, "path").map((l) => l.split(" ")[1])).toEqual(["src/b.ts"]);
		expect(group(r, "case")).toEqual([]);
	});

	test("with no work the given paths stand alone", async () => {
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		const r = await ask({ work: null, paths: ["src/a.ts"] });
		expect(r.head).toBe(`relations work=paths ref=${REF} tip=${REF}`);
		expect(group(r, "path")).toEqual([
			"path src/a.ts names=src/a.ts,src/old.ts present=yes",
		]);
	});
});

describe("other cases", () => {
	function world() {
		seed((db) => {
			workIssue(db, {
				body: "The work cites `src/r.ts:5` and src/a.ts:7.",
				comments: [{ at: day(2), marker: withPaths("src/c.ts") }],
			});
			// the same symbol on the path under its old name
			addIssue(db, 2, {
				title: "same symbol",
				lead: "src/old.ts::f::dead-code",
			});
			// a lead on a name of the path, another symbol
			addIssue(db, 3, { state: "CLOSED", lead: "src/old.ts::g::dead-code" });
			// its own paths= holds a work path
			addIssue(db, 4, {
				lead: "src/z.ts::h::dead-code",
				comments: [{ at: day(2), marker: withPaths("src/a.ts") }],
			});
			// the work's paths= holds its lead path
			addIssue(db, 5, { lead: "src/c.ts::k::dead-code" });
			// its lead comment cites a work path and its own path
			addIssue(db, 6, {
				lead: "src/q.ts::m::dead-code",
				comments: [
					{
						at: day(2),
						body: "See src/old.ts:12-20. The fault is in `src/q.ts:3` and src/q.ts.",
						marker: lead("", "src/q.ts::m::dead-code"),
					},
				],
			});
			// the work cites its path
			addIssue(db, 7, { lead: "src/r.ts::n::dead-code" });
			// cited only in a code block, in HTML, as a part of a longer path or with a bad line
			addIssue(db, 8, {
				lead: "src/u.ts::o::dead-code",
				body: [
					"```",
					"src/a.ts",
					"```",
					"<!-- src/a.ts -->",
					"lib/src/a.ts and src/a.ts:abc and src/a.ts:9-2",
				].join("\n"),
			});
			// no relation
			addIssue(db, 9, { lead: "src/v.ts::p::dead-code" });
		});
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${REF} src/c.ts`]: history([change(C, day(1), "src/c.ts", "Add")]),
		});
	}

	test("each kind of join, both directions of a citation, and the case lines in ascending order", async () => {
		world();
		syncedAt(SYNCED, SYNCED);
		const r = await ask();
		expect(group(r, "case")).toEqual([
			`case 2 state=OPEN lead=src/old.ts::f::dead-code on=src/a.ts rel=path,symbol cites=- cited=- own=- comments=0 text="same symbol"`,
			`case 3 state=CLOSED lead=src/old.ts::g::dead-code on=src/a.ts rel=path cites=- cited=- own=- comments=0 text="issue 3"`,
			`case 4 state=OPEN lead=src/z.ts::h::dead-code on=src/a.ts rel=paths cites=- cited=- own=- comments=1 text="issue 4"`,
			`case 5 state=OPEN lead=src/c.ts::k::dead-code on=src/c.ts rel=path,paths cites=- cited=- own=- comments=0 text="issue 5"`,
			`case 6 state=OPEN lead=src/q.ts::m::dead-code on=src/a.ts rel=cites cites=src/old.ts:12-20 cited=- own=src/q.ts:,src/q.ts:3 comments=1 text="issue 6"`,
			`case 7 state=OPEN lead=src/r.ts::n::dead-code on=src/r.ts rel=cited cites=- cited=src/r.ts:5 own=- comments=0 text="issue 7"`,
		]);
	});

	test("a path that ends in a full stop is cited in inline code as written, and in a sentence beside the path without it", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 2, {
				lead: "src/z.ts::g::dead-code",
				body: "Look at `src/file.`",
			});
			addIssue(db, 3, {
				lead: "src/y.ts::g::dead-code",
				body: "Look at src/a.ts.",
			});
		});
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${REF} src/file.`]: history([change(C, day(1), "src/file.", "Add")]),
		});
		const r = await ask({ paths: ["src/file."] });
		expect(
			group(r, "case").map((l) =>
				l.split(" ").filter((f) => /^(\d+|on=.*|cites=.*)$/.test(f)),
			),
		).toEqual([
			["2", "on=src/file.", "cites=src/file.:"],
			["3", "on=src/a.ts", "cites=src/a.ts:"],
		]);
	});

	test("a pull request relates its source cases and the cases on their paths", async () => {
		world();
		seed((db) => addPull(db, 30, { issues: [7], files: [] }));
		const r = await ask({ work: { kind: "pull", number: 30 } });
		// case 1 cites the path of its source case, so it relates the other way too
		expect(
			group(r, "case").map((l) =>
				l.split(" ").filter((f) => /^(\d+|rel=.*)$/.test(f)),
			),
		).toEqual([
			["1", "rel=cites"],
			["7", "rel=path,source"],
		]);
	});
});

describe("rulings", () => {
	const ruling = (stage: string, extra = "") =>
		mark("court", stage, ` sha=${SHA}${extra}`);

	test("the newest ruling of each related case with its kind, time and address, and none where the cache was synced whole", async () => {
		seed((db) => {
			workIssue(db, {
				comments: [{ at: day(2), marker: ruling("acquittal") }],
			});
			addIssue(db, 2, {
				lead: "src/a.ts::f::dead-code",
				comments: [
					{ at: day(2), marker: ruling("referral") },
					{ at: day(3), marker: ruling("conviction") },
				],
			});
			addIssue(db, 3, { lead: "src/a.ts::g::dead-code" });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
		const r = await ask();
		expect(group(r, "ruling")).toEqual([
			`ruling 2 kind=conviction at=${MARKER_AT} url=https://host.test/2#c1`,
			"ruling 3 none",
		]);
	});

	test("`incomplete` in place of `none` from a cache not synced in this entry, and no line for a clerk", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 3, { lead: "src/a.ts::g::dead-code" });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
		expect(
			group(await ask({ synced: { issues: false, pulls: true } }), "rulings"),
		).toEqual(["rulings incomplete cases=3 because=issues-unsynced"]);
		expect(group(await ask({ rulings: false }), "ruling")).toEqual([]);
		expect(group(await ask(), "ruling")).toEqual(["ruling 3 none"]);
	});
});

describe("open pull requests", () => {
	function world() {
		seed((db) => {
			workIssue(db);
			addIssue(db, 2, { lead: "src/a.ts::g::dead-code" });
			addPull(db, 20, { issues: [1], files: [], comments: 2 });
			addPull(db, 21, { issues: [2], files: ["src/other.ts"] });
			addPull(db, 22, { issues: [], files: ["src/old.ts", "src/a.ts"] });
			addPull(db, 23, { issues: [], files: ["src/a.ts"], trusted: false });
			addPull(db, 24, { issues: [], files: ["src/a.ts"], trusted: false });
			addPull(db, 25, { issues: [], files: ["src/none.ts"], trusted: false });
			// a writer's pull request of the work is counted, never named
			addPull(db, 26, { issues: [1], files: [], trusted: false });
			// inserted last, listed first
			addPull(db, 18, { issues: [], files: ["src/a.ts"] });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
	}

	test("the pull requests of the work and of a related case, those of a trusted author on a name of the path, and the writers' count", async () => {
		world();
		const r = await ask();
		expect(group(r, "pull")).toEqual([
			"pull 18 rel=files on=src/a.ts comments=0",
			"pull 20 rel=source on=src/a.ts comments=2",
			"pull 21 rel=source on=src/a.ts comments=0",
			"pull 22 rel=files on=src/a.ts comments=0",
		]);
		expect(group(r, "pulls")).toEqual(["pulls writers=3 on=src/a.ts"]);
	});

	test("the absence of a pull request on the paths needs a cache synced in this entry with the files of every pull request", async () => {
		seed((db) => {
			workIssue(db);
			addPull(db, 20, { files: ["src/other.ts"], trusted: false });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
		expect(group(await ask(), "pulls")).toEqual([
			"pulls none on=src/a.ts kept=trusted,writers",
		]);
		expect(
			group(await ask({ synced: { issues: false, pulls: false } }), "pulls"),
		).toEqual(["pulls incomplete on=src/a.ts because=pulls-unsynced"]);
		seed((db) => {
			addPull(db, 21, { files: null });
			addPull(db, 22, { files: null, trusted: false });
			addPull(db, 19, { files: null });
		});
		const bare = await ask();
		expect(group(bare, "pulls")).toEqual([
			"pulls incomplete on=src/a.ts because=files-unread",
		]);
		// the pull requests without files are named as not read, after the cache's own line
		const at = bare.lines.indexOf(`read pulls synced=${SYNCED}`);
		expect(bare.lines[at + 1]).toBe("unread files trusted=19,21 writers=1");
		expect(
			group(
				await ask({ synced: { issues: false, pulls: false } }),
				"unread",
			).filter((l) => l.startsWith("unread files")),
		).toHaveLength(1);
	});

	test("no `pulls none` beside a pull request line or the writers' count", async () => {
		seed((db) => {
			workIssue(db);
			// a source of the work that changes no file on its paths
			addPull(db, 20, { issues: [1], files: ["src/other.ts"] });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
		const named = await ask();
		expect(group(named, "pull")).toEqual([
			"pull 20 rel=source on=src/a.ts comments=0",
		]);
		expect(group(named, "pulls")).toEqual([]);
		seed((db) => {
			db.run("DELETE FROM pulls");
			addPull(db, 21, { issues: [1], files: ["src/other.ts"], trusted: false });
		});
		expect(group(await ask(), "pulls")).toEqual([
			"pulls writers=1 on=src/a.ts",
		]);
	});

	test("a pull request as the work is not related to itself", async () => {
		world();
		const r = await ask({ work: { kind: "pull", number: 22 } });
		expect(group(r, "pull").map((l) => l.split(" ")[1])).not.toContain("22");
	});
});

describe("the changes up to <ref>", () => {
	const OLD = [
		change(A, day(8), "src/a.ts", "Fix A"),
		change(B, day(7), "src/a.ts", "Fix B"),
		change(C, day(6), "src/a.ts", "Direct C"),
		change(D, day(5), "src/a.ts", "Quiet D"),
		change(F, day(5), "src/a.ts", "Quiet F"),
		change(E, day(4), "src/a.ts", "Plain E"),
		change(H, day(2), "src/a.ts", "Change H"),
	];
	const OWNERS: [string, number, number][] = [
		[A, 1, 3],
		[B, 4, 9],
		[C, 10, 10],
		[H, 11, 12],
		[E, 13, 13],
	];
	function world() {
		seed((db) => workIssue(db));
		histories({ [`${REF} src/a.ts`]: history(OLD, OWNERS) });
		links({
			[A]: [pullOf(5, "Fifth", [3, 1])],
			[B]: [pullOf(5, "Fifth", [3, 1])],
			[H]: [pullOf(6, "Sixth")],
			[C]: [],
			[D]: [],
			[F]: [],
		});
	}

	test("a line per merged pull request, a direct commit that owns lines, an unlinked commit, and the fold of the rest", async () => {
		world();
		const r = await ask();
		const at = (n: number) => day(10 + n);
		expect(
			r.lines.filter((l) => /^(merged|direct|unlinked|fold) /.test(l)),
		).toEqual([
			`merged 6 at=${at(6)} closes=- commit=${H}:11-12 text={"title":"Sixth","subjects":["Change H"]}`,
			`merged 5 at=${at(5)} closes=1,3 commit=${A}:1-3 commit=${B}:4-9 text={"title":"Fifth","subjects":["Fix A","Fix B"]}`,
			`direct ${C} at=${day(6)} lines=10 text="Direct C"`,
			`unlinked ${E} at=${day(4)} lines=13 text="Plain E"`,
			`fold count=2 ids=${D},${F}`,
		]);
	});

	const CARD = "**What is proposed.** `f` will *stop*\nearly.";
	const SPEC = mark("spec-writer", "spec", ` sha=${SHA}`);
	// the comments of pull request 5: a stranger's marker, a declined spec, a bot that writes
	// in the second of the approved spec, the approved spec
	const TALK: [id: string, author: string, at: string, body: string][] = [
		["IC_1", "stranger", day(2), SPEC],
		["IC_2", "bot", day(3), `Spec\n\n${SPEC}`],
		["IC_3", "ci", day(4), "a report"],
		["IC_4", "bot", day(4), `Spec\n\n${CARD}\n\n## Problem\nLong.\n\n${SPEC}`],
	];
	const keep = (number: number, approved = "IC_4", talk = TALK) =>
		seed((db) => {
			for (const [comment, author, at, body] of talk)
				db.run(
					"INSERT INTO closed_specs (precinct, number, id, author, at, body, url, approved) VALUES ('main', ?, ?, ?, ?, ?, ?, ?)",
					[
						number,
						comment,
						author,
						at,
						body,
						`https://host.test/${comment}`,
						Number(comment === approved),
					],
				);
		});
	const SPEC_5 = `spec 5 at=${day(4)} j=2 versions=2 comments=4 url=https://host.test/IC_4`;
	const TEXT_5 = ' text="`f` will *stop*\\nearly."';

	test("the approved spec of a merged pull request stands after it, with its card and its counts", async () => {
		world();
		keep(5);
		const { lines } = await ask();
		const at = lines.findIndex((l) => l.startsWith("merged 5 "));
		expect(lines[at + 1]).toBe(SPEC_5 + TEXT_5);
		expect(group({ lines }, "spec")).toHaveLength(1);
	});

	test("a spec shows no card when its pull request owns no line, or when it has none", async () => {
		seed((db) => workIssue(db));
		histories({ [`${REF} src/a.ts`]: history(OLD, [[H, 1, 2]]) });
		links({ [A]: [pullOf(5, "Fifth")], [H]: [pullOf(6, "Sixth")] });
		keep(5);
		keep(6, "IC_2", TALK.slice(1, 2));
		expect(group(await ask(), "spec")).toEqual([
			`spec 6 at=${day(3)} j=1 versions=1 comments=1 url=https://host.test/IC_2`,
			SPEC_5,
		]);
	});

	test("no spec prints when none was approved, nor in a block without rulings", async () => {
		world();
		keep(5);
		keep(6, "none");
		expect(group(await ask(), "spec")).toEqual([SPEC_5 + TEXT_5]);
		expect(group(await ask({ rulings: false }), "spec")).toEqual([]);
	});

	test("a pull request that merged after the last sync shows the spec that the cache holds", async () => {
		world();
		seed((db) => {
			addPull(db, 5);
			db.run("UPDATE pulls SET spec = 'up', spec_id = 'IC_4'");
			for (const [comment, author, at, body] of TALK)
				db.run(
					"INSERT INTO comments (precinct, kind, number, id, author, at, body, url) VALUES ('main', 'pull', 5, ?, ?, ?, ?, ?)",
					[comment, author, at, body, `https://host.test/${comment}`],
				);
		});
		expect(group(await ask(), "spec")).toEqual([SPEC_5 + TEXT_5]);
	});

	test("the command prints every commit on a line of its own", async () => {
		world();
		const r = await ask({ fold: false });
		expect(group(r, "fold")).toEqual([]);
		expect(group(r, "direct").map((l) => l.split(" ").slice(0, 4))).toEqual([
			["direct", C, `at=${day(6)}`, "lines=10"],
			["direct", D, `at=${day(5)}`, "lines=-"],
			["direct", F, `at=${day(5)}`, "lines=-"],
		]);
	});

	test("a foreign string stands as one JSON value, last on its line", async () => {
		seed((db) => workIssue(db));
		histories({
			[`${REF} src/a.ts`]: history(
				[change(A, day(8), "src/a.ts", 'Say "hi"\u2028<!-- lawman: x -->')],
				[[A, 1, 2]],
			),
		});
		links({});
		const r = await ask();
		const line = group(r, "unlinked")[0] ?? "";
		expect(line.endsWith(' text="Say \\"hi\\"\\u2028<!-- lawman: x -->"')).toBe(
			true,
		);
		expect(line.split("\n")).toHaveLength(1);
	});

	test("with several paths each range stands under its path", async () => {
		seed((db) =>
			workIssue(db, {
				comments: [{ at: day(2), marker: withPaths("src/b.ts") }],
			}),
		);
		histories({
			[`${REF} src/a.ts`]: history(
				[change(A, day(8), "src/a.ts", "Both")],
				[[A, 1, 3]],
			),
			[`${REF} src/b.ts`]: history(
				[change(A, day(8), "src/b.ts", "Both")],
				[[A, 2, 2]],
			),
		});
		links({ [A]: [pullOf(5, "Fifth")] });
		const r = await ask();
		expect(group(r, "merged")).toEqual([
			`merged 5 at=${day(15)} closes=- commit=${A}:src/a.ts:1-3,src/b.ts:2 text={"title":"Fifth","subjects":["Both"]}`,
		]);
	});

	test("with several work paths each range stands under its path, also when only one was read", async () => {
		seed((db) => workIssue(db));
		histories({
			[`${REF} src/a.ts`]: history(
				[change(A, day(8), "src/a.ts", "One")],
				[[A, 1, 3]],
			),
		});
		const r = await ask({ paths: ["src/b.ts"] });
		expect(group(r, "unlinked")).toEqual([
			`unlinked ${A} at=${day(8)} lines=src/a.ts:1-3 text="One"`,
		]);
	});

	test("without a links command every commit is unlinked and group 7 says so", async () => {
		world();
		command(configs("main"), "links", "exit 9");
		const r = await ask();
		expect(r.lines.filter((l) => l.startsWith("unlinked ")).length).toBe(7);
		expect(group(r, "merged")).toEqual([]);
		expect(r.lines).toContain("unread links");
		expect(r.notRead).toEqual([
			{ line: "links failed reason=exit" },
			expect.anything(),
		]);
	});
});

describe("the changes after <ref>", () => {
	function world(answered = true) {
		seed((db) => workIssue(db));
		histories({
			[`${REF} src/a.ts`]: OLD_A,
			[`${TIP} src/a.ts`]: history(
				[
					change(X2, day(13), "src/a.ts", "After two"),
					change(X1, day(12), "src/a.ts", "After one"),
					change(X3, day(12), "src/a.ts", "After three"),
					change(A, day(8), "src/a.ts", "Old"),
				],
				[
					[A, 1, 3],
					[X1, 4, 5],
					[X3, 6, 6],
				],
			),
		});
		links({
			[X1]: [pullOf(7, "Seventh")],
			[X3]: [],
			...(answered ? { [A]: [] } : {}),
		});
	}

	test("one line per change with its pull request and the lines it owns at the tip, newest first", async () => {
		world();
		const r = await ask({ tip: TIP });
		expect(group(r, "after")).toEqual([
			`after ${X2} at=${day(13)} pull=unread lines=- text="After two"`,
			`after ${X1} at=${day(12)} pull=7 lines=4-5 text="After one"`,
			`after ${X3} at=${day(12)} pull=none lines=6 text="After three"`,
		]);
	});

	test("`after none` when <ref> is the tip, and when no change touched the path", async () => {
		world();
		expect(group(await ask(), "after")).toEqual(["after none"]);
		histories({
			[`${REF} src/a.ts`]: OLD_A,
			[`${TIP} src/a.ts`]: OLD_A,
		});
		expect(group(await ask({ tip: TIP }), "after")).toEqual(["after none"]);
	});
});

describe("what was read", () => {
	test("each source with its time or its count, the same at a second build", async () => {
		seed((db) => workIssue(db));
		histories({
			[`${REF} src/a.ts`]: history(
				[
					change(A, day(8), "src/a.ts", "Fix"),
					change(B, day(7), "src/a.ts", "Quiet"),
				],
				[[A, 1, 3]],
			),
		});
		links({ [A]: [pullOf(5, "Fifth")], [B]: [] });
		syncedAt(SYNCED, null);
		const first = await ask();
		expect(first.lines.slice(-4)).toEqual([
			`read issues synced=${SYNCED}`,
			"unread pulls",
			`read history src/a.ts at=${REF}`,
			"read links asked=2 empty=1 unread=0",
		]);
		expect((await ask()).lines).toEqual(first.lines);
		// a history is read each time, and the empty link is asked again
		expect(starts("history")).toBe(2);
		expect(starts("links")).toBe(2);
	});
});

describe("a source that was not read", () => {
	test("without a history command the joins use the given names, and no absence, change or after line is printed", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 2, { lead: "src/old.ts::f::dead-code" });
			addIssue(db, 3, { lead: "src/a.ts::g::dead-code" });
			addPull(db, 20, { files: ["src/old.ts"] });
		});
		syncedAt(SYNCED, SYNCED);
		const r = await ask();
		expect(group(r, "path")).toEqual([
			"path src/a.ts names=src/a.ts present=unknown",
		]);
		expect(group(r, "case").map((l) => l.split(" ")[1])).toEqual(["3"]);
		// the rulings need only the issues cache, which was synced whole
		expect(group(r, "ruling")).toEqual(["ruling 3 none"]);
		expect(group(r, "cases")).toEqual([
			"cases incomplete on=src/a.ts because=history-unread",
		]);
		expect(group(r, "pull")).toEqual([]);
		expect(group(r, "pulls")).toEqual([
			"pulls incomplete on=src/a.ts because=history-unread",
		]);
		expect(group(r, "after")).toEqual([
			"after incomplete on=src/a.ts because=history-unread",
		]);
		expect(
			r.lines.filter((l) => /^(merged|direct|unlinked|fold) /.test(l)),
		).toEqual([]);
		expect(r.lines).toContain(`unread history src/a.ts at=${REF}`);
		expect(r.notRead).toEqual([
			{ line: expect.stringMatching(/^history empty: do it yourself: /) },
		]);
		expect(r.blocks[0]).toEqual({ line: r.head });
		expect(r.blocks[1]).toMatchObject({ label: "relations" });
		expect(r.blocks.slice(2)).toEqual(r.notRead);
	});

	test("a history answer with a dropped value gives no absence line", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 3, { lead: "src/a.ts::g::dead-code" });
		});
		histories({
			[`${REF} src/a.ts`]: history([
				change(A, day(8), "src/a.ts", "Fix"),
				change(B, day(7), "src/with space.ts", "Bad"),
			]),
		});
		syncedAt(SYNCED, SYNCED);
		const r = await ask();
		expect(group(r, "ruling")).toEqual(["ruling 3 none"]);
		expect(group(r, "pulls")).toEqual([
			"pulls incomplete on=src/a.ts because=history-partial",
		]);
		expect(group(r, "merged").concat(group(r, "unlinked"))).toHaveLength(1);
	});
});

describe("a history read in part", () => {
	const PARTIAL = history(
		[
			change(A, day(8), "src/a.ts", "Fix"),
			change(B, day(7), "src/with space.ts", "Bad"),
		],
		[[A, 1, 2]],
	);

	test("its line ends with partial, and its commits print lines=unknown and never fold", async () => {
		seed((db) => workIssue(db));
		histories({ [`${REF} src/a.ts`]: PARTIAL });
		links({ [A]: [] });
		const empty = await ask();
		expect(empty.lines).toContain(`read history src/a.ts at=${REF} partial`);
		expect(group(empty, "direct")).toEqual([
			`direct ${A} at=${day(8)} lines=unknown text="Fix"`,
		]);
		expect(group(empty, "fold")).toEqual([]);
		links({ [A]: [pullOf(5, "Fifth")] });
		expect(group(await ask(), "merged")).toEqual([
			`merged 5 at=${day(15)} closes=- commit=${A}:unknown text={"title":"Fifth","subjects":["Fix"]}`,
		]);
	});

	test("a partial answer at the tip gives lines=unknown after <ref> and no `after none`", async () => {
		seed((db) => workIssue(db));
		histories({
			[`${REF} src/a.ts`]: history([change(A, day(8), "src/a.ts", "Old")]),
			[`${TIP} src/a.ts`]: history(
				[
					change(X1, day(12), "src/a.ts", "After one"),
					change(B, day(7), "src/with space.ts", "Bad"),
				],
				[[X1, 4, 5]],
			),
		});
		const r = await ask({ tip: TIP });
		expect(group(r, "after")).toEqual([
			`after ${X1} at=${day(12)} pull=unread lines=unknown text="After one"`,
			"after incomplete on=src/a.ts because=history-partial",
		]);
		expect(r.lines).toContain(
			`read history src/a.ts at=${TIP} present=yes partial`,
		);
	});
});

describe("a history read in part at <ref>", () => {
	test("a commit of its tip history is not new, the paths read whole still print, and the group closes as incomplete", async () => {
		seed((db) => workIssue(db));
		histories({
			[`${REF} src/a.ts`]: history(
				[
					change(A, day(8), "src/a.ts", "Old"),
					change(B, day(7), "src/with space.ts", "Bad"),
				],
				[[A, 1, 3]],
			),
			[`${TIP} src/a.ts`]: history(
				[
					change(X1, day(12), "src/a.ts", "After one"),
					change(A, day(8), "src/a.ts", "Old"),
				],
				[[X1, 4, 5]],
			),
			[`${REF} src/b.ts`]: history([change(C, day(5), "src/b.ts", "Whole")]),
			[`${TIP} src/b.ts`]: history(
				[
					change(X2, day(13), "src/b.ts", "After two"),
					change(C, day(5), "src/b.ts", "Whole"),
				],
				[[X2, 1, 2]],
			),
		});
		const r = await ask({ tip: TIP, paths: ["src/b.ts"] });
		expect(group(r, "after")).toEqual([
			`after ${X2} at=${day(13)} pull=unread lines=src/b.ts:1-2 text="After two"`,
			"after incomplete on=src/a.ts,src/b.ts because=history-partial",
		]);
	});
});

describe("the names after <ref>", () => {
	test("a commit seen at <ref> under another name of the work is no change after it", async () => {
		seed((db) => workIssue(db));
		histories({
			[`${REF} src/a.ts`]: history([change(A, day(8), "src/old.ts", "Moved")]),
			[`${REF} src/b.ts`]: history([change(C, day(5), "src/b.ts", "Whole")]),
			[`${TIP} src/a.ts`]: history([change(X1, day(12), "src/a.ts", "New")]),
			[`${TIP} src/b.ts`]: history([
				change(A, day(8), "src/b.ts", "Moved"),
				change(C, day(5), "src/b.ts", "Whole"),
			]),
		});
		const r = await ask({ tip: TIP, paths: ["src/b.ts"] });
		expect(group(r, "after").map((l) => l.split(" ")[1])).toEqual([X1]);
		expect(group(r, "unlinked").map((l) => l.split(" ")[1])).toEqual([A, C]);
	});

	const AT_TIP = (present = true) =>
		history(
			[
				change(X1, day(12), "src/newer.ts", "Rename"),
				change(A, day(3), "src/a.ts", "Move"),
				change(B, day(1), "src/old.ts", "Add"),
			],
			[],
			present,
		);
	const absences = (r: { lines: string[] }) => [
		...group(r, "ruling"),
		...group(r, "pulls"),
	];

	test("a name that the history at the tip gives joins the names of the path", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 2, { lead: "src/newer.ts::g::dead-code" });
			addPull(db, 20, { files: ["src/newer.ts"] });
		});
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${TIP} src/a.ts`]: AT_TIP(),
		});
		const r = await ask({ tip: TIP });
		expect(group(r, "path")).toEqual([
			"path src/a.ts names=src/a.ts,src/newer.ts,src/old.ts present=yes",
		]);
		expect(group(r, "case").map((l) => l.split(" ").slice(1, 6))).toEqual([
			[
				"2",
				"state=OPEN",
				"lead=src/newer.ts::g::dead-code",
				"on=src/a.ts",
				"rel=path",
			],
		]);
		expect(group(r, "pull")).toEqual([
			"pull 20 rel=files on=src/a.ts comments=0",
		]);
		expect(r.lines).toContain(`read history src/a.ts at=${TIP} present=yes`);
	});

	test("a path that is not there at <ref> or at the tip, or whose tip was not read, gives `incomplete` and no `pulls none`", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 3, { lead: "src/a.ts::g::dead-code" });
			addPull(db, 20, { files: ["src/other.ts"], trusted: false });
		});
		syncedAt(SYNCED, SYNCED);
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${TIP} src/a.ts`]: AT_TIP(),
		});
		expect(absences(await ask({ tip: TIP }))).toEqual([
			"ruling 3 none",
			"pulls none on=src/a.ts kept=trusted,writers",
		]);
		const [gone, ungone, bare] = ["3", "4", "5"].map((c) => c.repeat(40)) as [
			string,
			string,
			string,
		];
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${gone} src/a.ts`]: AT_TIP(false),
			[`${ungone} src/a.ts`]: history(NAMES_OF_A.changes, [], false),
			[`${TIP} src/a.ts`]: AT_TIP(),
		});
		const atGone = await ask({ tip: gone });
		expect(absences(atGone)).toEqual([
			"ruling 3 none",
			"pulls incomplete on=src/a.ts because=path-gone-at-tip",
		]);
		expect(atGone.lines).toContain(
			`read history src/a.ts at=${gone} present=no`,
		);
		expect(absences(await ask({ ref: ungone, tip: TIP }))).toEqual([
			"ruling 3 none",
			"pulls incomplete on=src/a.ts because=path-absent-at-ref",
		]);
		const unread = await ask({ tip: bare });
		expect(absences(unread)).toEqual([
			"ruling 3 none",
			"pulls incomplete on=src/a.ts because=history-unread",
		]);
		expect(unread.lines).toContain(`unread history src/a.ts at=${bare}`);
	});
});

describe("the closing lines of the groups", () => {
	const closings = (r: { lines: string[] }) =>
		r.lines.filter((l) =>
			/^(cases|ruling \d+|rulings|pulls|after) (none|incomplete)/.test(l),
		);
	const TIP_ONLY_BAD = history([change(B, day(7), "src/with space.ts", "Bad")]);

	test("none when every source was read whole and nothing was found", async () => {
		seed((db) => {
			workIssue(db);
			addPull(db, 20, { files: ["src/other.ts"] });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
		expect(closings(await ask())).toEqual([
			"cases none on=src/a.ts",
			"pulls none on=src/a.ts kept=trusted,writers",
			"after none",
		]);
	});

	test("nothing more after case, ruling and pull request lines from sources read whole", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 3, {
				lead: "src/a.ts::g::dead-code",
				comments: [
					{ at: day(2), marker: mark("court", "acquittal", ` sha=${SHA}`) },
				],
			});
			addPull(db, 20, { issues: [1], files: ["src/other.ts"] });
		});
		readWhole();
		const r = await ask();
		oneCaseAndPull(r);
		expect(closings(r)).toEqual(["after none"]);
	});

	test("incomplete from caches not synced in this entry, also beside the lines that were printed", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 3, { lead: "src/a.ts::g::dead-code" });
			addPull(db, 20, { issues: [1], files: ["src/other.ts"] });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		const r = await ask();
		oneCaseAndPull(r);
		expect(closings(r)).toEqual([
			"cases incomplete on=src/a.ts because=issues-unsynced",
			"rulings incomplete cases=3 because=issues-unsynced",
			"pulls incomplete on=src/a.ts because=pulls-unsynced",
			"after none",
		]);
		// a cache that the sync of this entry did not reach is as unsynced as one never synced
		syncedAt(SYNCED, SYNCED);
		expect(
			closings(await ask({ synced: { issues: false, pulls: false } })),
		).toEqual([
			"cases incomplete on=src/a.ts because=issues-unsynced",
			"rulings incomplete cases=3 because=issues-unsynced",
			"pulls incomplete on=src/a.ts because=pulls-unsynced",
			"after none",
		]);
	});

	test("a pull request without files is named, with every other reason sorted beside it", async () => {
		seed((db) => {
			workIssue(db);
			addPull(db, 20, { files: null });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, null);
		expect(group(await ask(), "pulls")).toEqual([
			"pulls incomplete on=src/a.ts because=files-unread,pulls-unsynced",
		]);
	});

	test("a path with no history read, at one level of the paths and the tip", async () => {
		seed((db) => workIssue(db, { comments: [] }));
		syncedAt(SYNCED, SYNCED);
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${TIP} src/a.ts`]: history([change(X1, day(12), "src/a.ts", "Next")]),
		});
		const r = await ask({ tip: TIP, paths: ["src/b.ts"] });
		expect(closings(r)).toEqual([
			"cases incomplete on=src/a.ts,src/b.ts because=history-unread",
			"pulls incomplete on=src/a.ts,src/b.ts because=history-unread",
			"after incomplete on=src/a.ts,src/b.ts because=history-unread",
		]);
		// the changes of the path that was read stay, and the gap closes the group after them
		expect(group(r, "after")).toEqual([
			`after ${X1} at=${day(12)} pull=unread lines=- text="Next"`,
			"after incomplete on=src/a.ts,src/b.ts because=history-unread",
		]);
	});

	test("a partial history at the tip with no change after <ref> closes as incomplete", async () => {
		seed((db) => workIssue(db));
		syncedAt(SYNCED, SYNCED);
		histories({
			[`${REF} src/a.ts`]: NAMES_OF_A,
			[`${TIP} src/a.ts`]: TIP_ONLY_BAD,
		});
		const r = await ask({ tip: TIP });
		expect(closings(r)).toContain(
			"after incomplete on=src/a.ts because=history-partial",
		);
		expect(closings(r)).toContain(
			"pulls incomplete on=src/a.ts because=history-partial",
		);
	});

	test("a lead text that cleaning withheld is a gap, so no `cases none` and no `pulls none` stand on it", async () => {
		seed((db) => {
			workIssue(db);
			// the lead marker is cached, the text that carries it is withheld
			addIssue(db, 2, { lead: "src/z.ts::g::dead-code", withheld: true });
			addIssue(db, 3, {
				lead: "src/y.ts::g::dead-code",
				comments: [
					{
						at: day(2),
						marker: lead("", "src/y.ts::g::dead-code"),
						withheld: true,
					},
				],
			});
			addPull(db, 20, { issues: [2], files: ["src/other.ts"] });
		});
		readWhole();
		const r = await ask();
		expect(group(r, "case")).toEqual([]);
		expect(closings(r)).toEqual([
			"cases incomplete on=src/a.ts because=lead-unread",
			"pulls incomplete on=src/a.ts because=lead-unread",
			"after none",
		]);
		expect(r.lines.join("\n")).not.toContain(WITHHELD);
	});

	test("a sync that commits while a host operation runs changes none of the facts already read", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 2, { lead: "src/z.ts::g::dead-code" });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
		// the history command rewrites the lead text of case 2 to cite the work path, as a sync would
		const place = configs("main");
		const answer = `cat "history-$1-$(printf %s "$2" | tr / _)"`;
		command(
			place,
			"history",
			`LAWMAN_DB="${dbFile}" "${process.execPath}" -e 'import { Database } from "bun:sqlite"; new Database(process.env.LAWMAN_DB).run("UPDATE issues SET body = ? WHERE issue = 2", ["see src/a.ts:3"])'\n${answer}`,
		);
		const r = await ask();
		expect(group(r, "case")).toEqual([]);
	});

	test("the command syncs no cache and gives last-sync in place of the unsynced codes", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 3, { lead: "src/a.ts::g::dead-code" });
			addPull(db, 20, { files: null });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		syncedAt(SYNCED, SYNCED);
		const out = (
			await inprocAsync(BASE, [
				"relations",
				"main",
				"--ref",
				REF,
				"--tip",
				REF,
				"--issue",
				"1",
			])
		).out;
		for (const line of [
			"cases incomplete on=src/a.ts because=last-sync",
			"rulings incomplete cases=3 because=last-sync",
			"pulls incomplete on=src/a.ts because=files-unread,last-sync",
			"after none",
		])
			expect(out).toContain(`\n${line}\n`);
	});
});

describe("the relations command", () => {
	const run = (...args: string[]) =>
		inprocAsync(BASE, ["relations", "main", ...args]);
	const base = ["--ref", REF, "--tip", TIP];

	test("prints part 1 of the block of the paths with no open tick, and the work's head line beside an issue or a pull request", async () => {
		seed((db) => {
			workIssue(db);
			addPull(db, 9, { files: ["src/f.ts"] });
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		const paths = await run(...base, "src/a.ts");
		expect(paths.code).toBe(0);
		expect(paths.out.split("\n")[0]).toMatch(
			/^lawman input 1 relations=main id=[0-9a-f]{8} part 1 of 1$/,
		);
		expect(paths.out).toContain(
			`\nrelations work=paths ref=${REF} tip=${TIP}\n`,
		);
		expect(paths.out).toContain("\npath src/a.ts names=src/a.ts,src/old.ts ");
		const issue = await run(...base, "--issue", "1");
		expect(issue.out).toContain(
			`\nrelations work=issue 1 ref=${REF} tip=${TIP}\n`,
		);
		expect(issue.out).toContain("\npath src/a.ts ");
		const pull = await run(...base, "--pull", "9");
		expect(pull.out).toContain(
			`\nrelations work=pull 9 ref=${REF} tip=${TIP}\n`,
		);
		expect(pull.out).toContain("\npath src/f.ts ");
	});

	test("--no-rulings leaves the rulings out of the block", async () => {
		seed((db) => {
			workIssue(db);
			addIssue(db, 2, {
				lead: "src/a.ts::g::dead-code",
				comments: [
					{ at: day(2), marker: mark("court", "conviction", ` sha=${SHA}`) },
				],
			});
		});
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		expect((await run(...base, "--issue", "1")).out).toContain("\nruling 2 ");
		const without = await run(...base, "--no-rulings", "--issue", "1");
		expect(without.code).toBe(0);
		expect(without.out).toContain("\ncase 2 ");
		expect(without.out).not.toContain("ruling ");
	});

	test("--part picks a part of the block, and a part past the last exits 1", async () => {
		config("input_chars: 250\n");
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		// the id must stay the same when the next call finds this link stored
		links({ [A]: [pullOf(5, "Fifth")] });
		const first = await run(...base, "src/a.ts");
		const n = Number(/ of (\d+)\n/.exec(first.out)?.[1]);
		expect(n).toBeGreaterThan(1);
		const second = await run(...base, "--part", "2", "src/a.ts");
		expect(second.out.split("\n")[0]).toBe(
			first.out.split("\n")[0]?.replace("part 1 of", "part 2 of"),
		);
		const past = await run(...base, "--part", String(n + 1), "src/a.ts");
		expect(past.code).toBe(1);
		expect(past.err).toContain(`part ${n + 1} is out of range`);
	});

	test("every part names the whole block by the hash of its lines, and no line of the block is cut", async () => {
		config("input_chars: 250\n");
		histories({ [`${REF} src/a.ts`]: NAMES_OF_A });
		const block = await ask({
			work: null,
			tip: TIP,
			paths: ["src/a.ts"],
			fold: false,
			synced: null,
		});
		const id = new Bun.CryptoHasher("sha256")
			.update(block.lines.join("\n"))
			.digest("hex")
			.slice(0, 8);
		const parts = [];
		for (let k = 1; ; k++) {
			const r = await run(...base, "--part", String(k), "src/a.ts");
			if (r.code !== 0) break;
			parts.push(r.out.trimEnd().split("\n"));
		}
		expect(parts.length).toBeGreaterThan(1);
		expect(parts.map((lines) => lines[0])).toEqual(
			parts.map(
				(_, i) =>
					`lawman input 1 relations=main id=${id} part ${i + 1} of ${parts.length}`,
			),
		);
		// the lines of the fence, whole and in order, across the parts
		const outside = [block.head, ...block.notRead.flatMap(render)];
		expect(
			parts.flatMap((lines) =>
				lines
					.slice(1, -1)
					.filter((l) => !l.startsWith("~~~") && !outside.includes(l)),
			),
		).toEqual(block.lines);
		// a changed block gives another id
		histories({
			[`${REF} src/a.ts`]: history([change(C, day(1), "src/a.ts", "Other")]),
		});
		const changed = await run(...base, "src/a.ts");
		expect(changed.out.split("\n")[0]).not.toContain(`id=${id}`);
	});

	test.each([
		["no revision pair", ["src/a.ts"]],
		["no tip", ["--ref", REF, "src/a.ts"]],
		["no path and no work", base],
		["an issue and a pull request", [...base, "--issue", "1", "--pull", "2"]],
		["a repeated option", [...base, "--ref", REF, "src/a.ts"]],
		[
			"a repeated --no-rulings",
			[...base, "--no-rulings", "--no-rulings", "src/a.ts"],
		],
		["an unknown option", [...base, "--also", "1", "src/a.ts"]],
		["an option without a value", [...base, "src/a.ts", "--part"]],
		["an issue number that is no count", [...base, "--issue", "x"]],
		["a part that is no count", [...base, "--part", "0", "src/a.ts"]],
		["a path outside its class", [...base, "src/a b.ts"]],
		["a revision outside its class", ["--ref", "-x", "--tip", TIP, "src/a.ts"]],
	])("%s is a usage error", async (_, args) => {
		const r = await run(...args);
		expect(r.code).toBe(1);
		expect(r.out).toBe("");
		expect(r.err.length).toBeGreaterThan(0);
	});

	test("an unknown precinct and a missing precinct are usage errors", async () => {
		const unknown = await inprocAsync(BASE, [
			"relations",
			"other",
			...base,
			"src/a.ts",
		]);
		expect(unknown.code).toBe(1);
		expect(unknown.err).toContain("unknown precinct: other");
		expect((await inprocAsync(BASE, ["relations"])).code).toBe(1);
	});
});

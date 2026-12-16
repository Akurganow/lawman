import { describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import {
	convicted,
	handed,
	human,
	put,
	ruled,
	type Spec,
	T,
} from "./cases-fixture";
import {
	CONFIG,
	config,
	content,
	LAW_COMMIT,
	lawVersion,
	lines,
} from "./input-test-fixture";
import { emptyLine } from "./operations";
import {
	command,
	configs,
	RECORDS,
	recording,
	shared,
} from "./operations-test-fixture";
import { SPEC } from "./pulls-fixture";
import {
	ACTING,
	acquittal,
	BASE,
	cachePull,
	call,
	caseMark,
	charge,
	defence,
	dir,
	JOURNAL,
	later,
	mark,
	order,
	precinct,
	rows,
	SHA,
	seed,
	tempDb,
} from "./test-helpers";
import {
	CONSTITUTION,
	departmentPage,
	host,
	input,
	leadIn,
	orderOf,
	setUp,
	skeleton,
	start,
} from "./tick-start-test-fixture";

tempDb();

const withLead = (department: string, ...marks: string[]): Spec => ({
	body: [leadIn(department)],
	comments: marks.map((body, i) => [T(10 + i), body]),
});
const HEAD = (role: string, tick = 1) =>
	`lawman input 1 role=${role} tick=${tick} part 1 of 1`;
const TREE = (tick = 1) => `tree=${join(dir, "runs", String(tick), "tree")}`;
const CONSENT = "consent jev=no catalog=no licenses=no";
const RAN = () => ["language=en", TREE(), CONSENT, `login=${ACTING}`];
const ORDER = (issue = "3", department = "-") => [
	`order 1 main o/main ${department} ${issue}`,
];
const REVISION = `revision=${SHA}`;
const CONSTITUTION_FENCES = ["~lint", "~constitution"];
const ISSUE_TEXT = ["~title", "~issue"];
const END = "end part 1 of 1";
// a rebuilt group leaves the block to the role's own run of the command
const REBUILT = (work: string) =>
	`relations rebuilt: run bin/journal relations main --ref <ref> --tip <tip> ${work} <paths>`;
// the head line and fence of the relations; the fixtures have no history command, so a work with a path has the not-read line beside them
const RELATIONS = (work: string, withPath = true) => [
	`relations work=${work} ref=${SHA} tip=${SHA}`,
	"~relations",
	...(withPath ? [emptyLine("history")] : []),
];
// every role syncs the tracker and the pull requests
const SYNCED = ["issues", "pulls"];
const SPEC_PULL = {
	number: 7,
	author: ACTING,
	closes: [3],
	comments: [{ body: SPEC, author: ACTING, up: ["maint-a"] }],
};

type Case = {
	order: { issue?: number; department?: string };
	setup: () => void;
	skeleton: () => string[];
};

const CASES: Record<string, Case> = {
	patrol: {
		order: { department: "fixtures" },
		setup: () =>
			host({
				tree: {
					"LAWMAN.md": CONSTITUTION,
					".lawman/departments/fixtures.md": departmentPage("fixtures"),
				},
			}),
		skeleton: () => [
			...RAN(),
			...ORDER("-", "fixtures"),
			REVISION,
			...SYNCED,
			...CONSTITUTION_FENCES,
			"department fixtures place=1",
			"~lint",
			"~department",
			"precedents none",
		],
	},
	"response-unit": {
		order: { issue: 3 },
		setup: () => host({ issues: { 3: human("OPEN") } }),
		skeleton: () => [
			...RAN(),
			...ORDER(),
			REVISION,
			...SYNCED,
			"need=intake",
			...CONSTITUTION_FENCES,
			"precedents none",
			...ISSUE_TEXT,
		],
	},
	oversight: {
		order: {},
		setup: () => host({ tree: { "LAWMAN.md": CONSTITUTION } }),
		skeleton: () => [
			...RAN(),
			...ORDER("-"),
			REVISION,
			...SYNCED,
			...CONSTITUTION_FENCES,
			"precedents none",
		],
	},
	investigation: {
		order: { issue: 3 },
		setup: () => host({ issues: { 3: withLead("fixtures") } }),
		skeleton: () => [
			...RAN(),
			...ORDER(),
			REVISION,
			...SYNCED,
			"need=investigation",
			...RELATIONS("issue 3"),
			...CONSTITUTION_FENCES,
			"precedents none",
			...ISSUE_TEXT,
		],
	},
	prosecutor: {
		order: { issue: 3 },
		setup: () => host({ issues: { 3: withLead("fixtures", caseMark()) } }),
		skeleton: () => [
			...RAN(),
			...ORDER(),
			REVISION,
			...SYNCED,
			"need=prosecutor",
			...RELATIONS("issue 3"),
			...CONSTITUTION_FENCES,
			"precedents none",
			...ISSUE_TEXT,
			"comment at=2026-10-14T10:00:00Z",
			"~comment",
		],
	},
	defender: {
		order: { issue: 3 },
		setup: () => {
			host({ issues: { 3: withLead("fixtures", caseMark(), charge()) } });
			mkdirSync(join(dir, "departments"));
			writeFileSync(
				join(dir, "departments", "fixtures.md"),
				departmentPage("fixtures"),
			);
		},
		skeleton: () => [
			...RAN(),
			...ORDER(),
			REVISION,
			...SYNCED,
			"need=defender",
			...RELATIONS("issue 3"),
			...CONSTITUTION_FENCES,
			"department fixtures place=2",
			"~lint",
			"~department",
			"precedents none",
			...ISSUE_TEXT,
			"comment at=2026-10-14T10:00:00Z",
			"~comment",
			"comment at=2026-10-14T11:00:00Z",
			"~comment",
		],
	},
	court: {
		order: { issue: 3 },
		setup: () =>
			host({
				issues: { 3: withLead("logic", caseMark(), charge(), defence()) },
			}),
		skeleton: () => [
			...RAN(),
			...ORDER(),
			REVISION,
			...SYNCED,
			"need=court",
			...RELATIONS("issue 3"),
			...CONSTITUTION_FENCES,
			"department logic place=3",
			"~lint",
			"~department",
			"precedents none",
			...ISSUE_TEXT,
			...[10, 11, 12].flatMap((h) => [`comment at=${T(h)}`, "~comment"]),
		],
	},
	clerk: {
		order: { issue: 3 },
		setup: () =>
			host({
				issues: { 3: human("OPEN") },
				pulls: [
					{
						number: 7,
						author: ACTING,
						closes: [3],
						body: "<!-- pipeline-work-fingerprint: old-work sources=#3 -->",
					},
				],
			}),
		skeleton: () => [
			...RAN(),
			...ORDER(),
			REVISION,
			...SYNCED,
			"need=clerk",
			...RELATIONS("issue 3", false),
			...ISSUE_TEXT,
			"~pull",
		],
	},
	"spec-writer": {
		order: { issue: 7 },
		setup: () => {
			host({
				issues: { 3: handed(7) },
				pulls: [{ number: 7, author: ACTING, closes: [3] }],
			});
		},
		skeleton: () => [
			...RAN(),
			...ORDER("7"),
			REVISION,
			...SYNCED,
			"need=spec-writer",
			...RELATIONS("pull 7", false),
			...CONSTITUTION_FENCES,
			"precedents none",
			"~pull",
		],
	},
	executor: {
		order: { issue: 7 },
		setup: () => {
			host({ issues: { 3: handed(7) }, pulls: [SPEC_PULL] });
		},
		skeleton: () => [
			...RAN(),
			...ORDER("7"),
			REVISION,
			...SYNCED,
			"need=executor",
			...RELATIONS("pull 7", false),
			...CONSTITUTION_FENCES,
			"precedents none",
			"~pull",
			"comment at=2026-10-14T09:00:00Z",
			"~comment",
		],
	},
};

const ticks = () =>
	rows(
		"SELECT id, role, precinct, department, dispatch, outcome, parts FROM ticks",
	);
const orders = () => rows("SELECT id, taken_at, outcome FROM dispatches");

describe("tick start with an order", () => {
	test.each(Object.keys(CASES))(
		"%s takes the order and prints its whole start",
		(role) => {
			const c = CASES[role] as Case;
			setUp();
			orderOf(role, c.order);
			c.setup();
			const r = start(role);
			expect(r.code).toBe(0);
			expect(skeleton(r.out)).toEqual([HEAD(role), ...c.skeleton(), END]);
			expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
			const [t] = ticks();
			expect(t).toMatchObject({
				role,
				precinct: "main",
				department: c.order.department ?? null,
				dispatch: 1,
				outcome: null,
			});
			expect(JSON.parse(String(t?.parts))).toEqual([r.out.replace(/\n$/, "")]);
			expect(input("1", "--part", "1").out).toBe(r.out);
		},
	);

	test("the language of the installation prints before the login", () => {
		setUp(`${CONFIG}user_language: pt-BR\n`);
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		const r = start("investigation");
		expect(lines(r.out).slice(1, 5)).toEqual([
			"language=pt-BR",
			TREE(),
			CONSENT,
			`login=${ACTING}`,
		]);
	});

	test("the consents of the order's precinct print after the tree", () => {
		setUp(
			`${CONFIG}typesafe: no\ntypesafe_precincts: main=yes\ncatalog: yes\ncatalog_precincts: other=yes main=yes\nlicense_precincts: main=yes\n`,
		);
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		const r = start("investigation");
		expect(lines(r.out).slice(2, 4)).toEqual([
			TREE(),
			"consent jev=no catalog=yes licenses=yes",
		]);
	});

	test("alarms print first", () => {
		setUp();
		// a tick with no end record while a later tick of its role exists
		seed((d) => {
			d.run("INSERT INTO ticks (role, started_at) VALUES ('court', ?)", [BASE]);
			d.run("INSERT INTO ticks (role, started_at) VALUES ('court', ?)", [
				later(1),
			]);
		});
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		const r = start("investigation", 1, later(0, 30));
		expect(lines(r.out)[1]).toBe(
			`ALARM tick-hung 1 court started ${BASE}; when its run has stopped: remove its worktree, then end it with bin/journal tick end 1 --outcome stopped-run-killed`,
		);
		// the third tick takes order 1: the line names the tick, not the order
		expect(lines(r.out)).toContainEqual(TREE(3));
	});

	test("the issue title prints in its own fence after the character layer", () => {
		setUp();
		orderOf("investigation", { issue: 3 });
		host({ issues: { 3: withLead("fixtures") } });
		const r = start("investigation");
		expect(r.out).toContain("\n~~~title\nissue 3\n~~~\n~~~issue\n");
	});

	test("the stored parts of lines join to the unsplit group, and tick input returns each part's stored bytes", () => {
		const startAt = (size: number) => {
			setUp(`${CONFIG}input_chars: ${size}\n`);
			orderOf("defender", { issue: 3 });
			CASES.defender?.setup();
			return start("defender").out;
		};
		const whole = content(startAt(1_000_000));
		rmSync(dir, { recursive: true, force: true });
		mkdirSync(dir);
		startAt(300);
		const stored = JSON.parse(String(ticks()[0]?.parts)) as string[];
		expect(stored.length).toBeGreaterThan(3);
		// the long blocks here are the constitution and the page, which split by lines;
		// a case text above the size would be cut, so none of these is
		expect(stored.join("\n")).not.toContain("\ncut kept=");
		for (const [i, part] of stored.entries())
			expect(input("1", "--part", String(i + 1)).out).toBe(`${part}\n`);
		// a fence cut at a part's end opens again with the same label in the next part
		const joined = stored.map(content).reduce((all, next) => {
			const close = all.at(-1) ?? "";
			const opened = all.findLast((l) => l.startsWith(close) && l !== close);
			const cut = /^~+$/.test(close) && next[0] === opened;
			return [
				...(cut ? all.slice(0, -1) : all),
				...(cut ? next.slice(1) : next),
			];
		}, [] as string[]);
		expect(joined).toEqual(whole);
	});

	test("a tick the journal ends prints one part even above the size", () => {
		setUp(`${CONFIG}input_chars: 40\n`);
		orderOf("investigation", { issue: 3 });
		host({ issues: { 3: withLead("fixtures", caseMark()) } });
		const r = start("investigation");
		expect(lines(r.out)[0]).toBe(HEAD("investigation"));
		expect(lines(r.out).at(-1)).toBe(END);
		expect(content(r.out).join("\n").length).toBeGreaterThan(40);
	});

	test("a group above the size splits into stored parts, and the end of the tick clears them", () => {
		setUp(`${CONFIG}input_chars: 400\n`);
		orderOf("prosecutor", { issue: 3 });
		CASES.prosecutor?.setup();
		const first = start("prosecutor").out;
		const n = Number(/ of (\d+)$/.exec(lines(first)[0] ?? "")?.[1]);
		expect(n).toBeGreaterThan(1);
		const all = [
			first,
			...Array.from(
				{ length: n - 1 },
				(_, i) => input("1", "--part", String(i + 2)).out,
			),
		];
		for (const [i, part] of all.entries()) {
			expect(lines(part)[0]).toBe(
				`lawman input 1 role=prosecutor tick=1 part ${i + 1} of ${n}`,
			);
			expect(lines(part).at(-1)).toBe(`end part ${i + 1} of ${n}`);
			expect(
				content(part).reduce((s, l) => s + [...l].length + 1, 0),
			).toBeLessThanOrEqual(400);
		}
		const past = input("1", "--part", String(n + 1));
		expect(past.code).toBe(1);
		expect(past.err).toContain(
			`part ${n + 1} is out of range; there are ${n} parts`,
		);
		expect(
			call(BASE, [
				"tick",
				"end",
				"1",
				"--outcome",
				"charged",
				"--precinct",
				"main",
				"--dispatch",
				"1",
			]).code,
		).toBe(0);
		expect(ticks()[0]?.parts).toBeNull();
		expect(input("1", "--part", "1").code).toBe(1);
	});
});

const STALE: [string, Record<number, Spec>, number][] = [
	["response-unit", { 3: withLead("fixtures") }, 3],
	["response-unit", { 3: human("CLOSED") }, 3],
	["investigation", { 3: withLead("fixtures", caseMark()) }, 3],
	["investigation", { 3: { ...withLead("fixtures"), state: "CLOSED" } }, 3],
	["prosecutor", { 3: withLead("fixtures") }, 3],
	[
		"prosecutor",
		{ 3: { ...withLead("fixtures", caseMark()), state: "CLOSED" } },
		3,
	],
	["defender", { 3: withLead("fixtures", caseMark()) }, 3],
	[
		"defender",
		{ 3: { ...withLead("fixtures", caseMark(), charge()), state: "CLOSED" } },
		3,
	],
	["court", { 3: withLead("fixtures", caseMark(), charge()) }, 3],
	[
		"court",
		{
			3: {
				...withLead("fixtures", caseMark(), charge(), defence()),
				state: "CLOSED",
			},
		},
		3,
	],
	["clerk", { 3: withLead("fixtures") }, 3],
	["spec-writer", {}, 7],
	["executor", {}, 7],
];

describe("a stale order", () => {
	test.each(STALE)(
		"%s ends the tick silent and closes the order after the sync",
		(role, issues, n) => {
			setUp();
			orderOf(role, { issue: n });
			host({ issues });
			const r = start(role);
			const [stage] = lines(r.out).filter((l) => l.startsWith("need="));
			expect(lines(r.out).slice(-3)).toEqual([
				"ended silent",
				`report Order stale: ${stage}`,
				END,
			]);
			expect(lines(r.out)[0]).toBe(HEAD(role));
			expect(skeleton(r.out).filter((l) => l.startsWith("~"))).toEqual([]);
			expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: "silent" }]);
			expect(ticks()[0]).toMatchObject({ outcome: "silent", parts: null });
		},
	);

	test("after the role's own sync, tick input prints the stage and closes nothing", () => {
		setUp();
		orderOf("investigation", { issue: 3 });
		host({ issues: { 3: withLead("fixtures", caseMark()) } });
		rmSync(join(configs("main"), "issues"));
		const r = start("investigation");
		expect(lines(r.out).slice(-2)).toEqual(["self issues", END]);
		put({ 3: withLead("fixtures", caseMark()) });
		const again = input("1");
		expect(again.code).toBe(0);
		expect(skeleton(again.out)).toEqual([
			HEAD("investigation"),
			"language=en",
			TREE(),
			CONSENT,
			"need=prosecutor",
			REBUILT("--issue 3"),
			...ISSUE_TEXT,
			"comment at=2026-10-14T10:00:00Z",
			"~comment",
			"self constitution",
			"self precedents .lawman/precedents/",
			END,
		]);
		expect(orders()[0]?.outcome).toBeNull();
		expect(ticks()[0]?.outcome).toBeNull();
	});
});

type Ending = {
	name: string;
	role: string;
	order: { issue?: number; department?: string };
	setup: () => void;
	outcome: string;
	report: string;
	taken: boolean;
};

const ENDINGS: Ending[] = [
	{
		name: "a missing config.yaml",
		role: "investigation",
		order: { issue: 3 },
		setup: () => rmSync(join(dir, "config.yaml")),
		outcome: "failed",
		report: "config.yaml is missing",
		taken: false,
	},
	{
		name: "a config.yaml without acting_login",
		role: "investigation",
		order: { issue: 3 },
		setup: () => config("harness: hermes\n"),
		outcome: "failed",
		report: "config.yaml has no acting_login",
		taken: false,
	},
	{
		name: "a law folder at another commit",
		role: "investigation",
		order: { issue: 3 },
		setup: () => lawVersion("2".repeat(40)),
		outcome: "stopped-law-drift",
		report: "the law folder is not at law_commit",
		taken: false,
	},
	{
		name: "a law_commit outside its class",
		role: "investigation",
		order: { issue: 3 },
		setup: () => config(CONFIG.replace(LAW_COMMIT, "../x")),
		outcome: "stopped-law-drift",
		report: "a value is not safe",
		taken: false,
	},
	{
		name: "another identity",
		role: "investigation",
		order: { issue: 3 },
		setup: () => host({ login: "someone-else" }),
		outcome: "stopped-identity-changed",
		report: "Host identity changed: someone-else",
		taken: false,
	},
	{
		name: "an issue order without a number",
		role: "investigation",
		order: {},
		setup: () => host(),
		outcome: "failed",
		report: "The order has no issue number",
		taken: true,
	},
	{
		name: "a pull request order without a number",
		role: "executor",
		order: {},
		setup: () => host(),
		outcome: "failed",
		report: "The order has no pull request number",
		taken: true,
	},
	{
		name: "a patrol order with an issue",
		role: "patrol",
		order: { issue: 3, department: "fixtures" },
		setup: () => host(),
		outcome: "failed",
		report: "The patrol order has an issue number or no department",
		taken: true,
	},
	{
		name: "a patrol order without a department",
		role: "patrol",
		order: {},
		setup: () => host(),
		outcome: "failed",
		report: "The patrol order has an issue number or no department",
		taken: true,
	},
	{
		name: "no constitution",
		role: "investigation",
		order: { issue: 3 },
		setup: () =>
			host({ issues: { 3: withLead("fixtures") }, tree: { "a.md": "x" } }),
		outcome: "skipped-no-constitution",
		report: `No constitution at ${SHA}`,
		taken: true,
	},
	{
		name: "an older constitution",
		role: "investigation",
		order: { issue: 3 },
		setup: () =>
			host({
				issues: { 3: withLead("fixtures") },
				tree: {
					"LAWMAN.md": CONSTITUTION.replace(
						"contract_version: 4",
						"contract_version: 3",
					),
				},
			}),
		outcome: "skipped-contract-version",
		report: `Constitution check failed at ${SHA}`,
		taken: true,
	},
	{
		name: "a bad constitution",
		role: "investigation",
		order: { issue: 3 },
		setup: () =>
			host({
				issues: { 3: withLead("fixtures") },
				tree: { "LAWMAN.md": CONSTITUTION.replace("## Fence", "## Other") },
			}),
		outcome: "skipped-bad-constitution",
		report: `Constitution check failed at ${SHA}`,
		taken: true,
	},
	{
		name: "a department name outside the class",
		role: "patrol",
		order: { department: "Bad" },
		setup: () => host(),
		outcome: "stopped-bad-department",
		report: "The department name is not safe",
		taken: true,
	},
	{
		name: "a department page that fails its check",
		role: "patrol",
		order: { department: "fixtures" },
		setup: () =>
			host({
				tree: {
					"LAWMAN.md": CONSTITUTION,
					".lawman/departments/fixtures.md": departmentPage("other"),
				},
			}),
		outcome: "stopped-bad-department",
		report: "Department page check failed: fixtures",
		taken: true,
	},
	{
		name: "a department page in no place",
		role: "patrol",
		order: { department: "nowhere" },
		setup: () => host(),
		outcome: "stopped-bad-department",
		report: "Department page check failed: nowhere",
		taken: true,
	},
];

const TEXT_FENCES = [
	"~title",
	"~constitution",
	"~department",
	"~issue",
	"~pull",
	"~comment",
];

describe("an outcome the journal writes", () => {
	test.each(ENDINGS)("$name ends the tick with $outcome", (e) => {
		setUp();
		seed((d) => order(d, "main", e.role, e.order));
		e.setup();
		const r = start(e.role);
		expect(r.code).toBe(0);
		expect(lines(r.out)[0]).toBe(HEAD(e.role));
		expect(lines(r.out).slice(-3)).toEqual([
			`ended ${e.outcome}`,
			`report ${e.report}`,
			END,
		]);
		expect(skeleton(r.out).filter((l) => TEXT_FENCES.includes(l))).toEqual([]);
		expect(ticks()[0]).toMatchObject({ outcome: e.outcome, parts: null });
		if (e.taken) {
			expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: e.outcome }]);
			return;
		}
		expect(orders()).toEqual([{ id: 1, taken_at: null, outcome: null }]);
		config(CONFIG);
		lawVersion();
		CASES.investigation?.setup();
		expect(start(e.role, 1, later(1)).out).toContain(
			"\norder 1 main o/main - 3\n",
		);
	});

	test("the constitution outcomes and the department outcomes print only the lint fence", () => {
		setUp();
		orderOf("patrol", { department: "fixtures" });
		host({
			tree: {
				"LAWMAN.md": CONSTITUTION,
				".lawman/departments/fixtures.md": departmentPage("other"),
			},
		});
		expect(
			skeleton(start("patrol").out).filter((l) => l.startsWith("~")),
		).toEqual(["~lint", "~lint"]);
	});

	test("an order another run closed first ends the tick silent with no order", () => {
		setUp();
		orderOf("investigation", { issue: 3 });
		host({ issues: { 3: withLead("fixtures") } });
		const closer = `const { open } = await import(${JSON.stringify(join(JOURNAL, "src", "db"))});
const db = open();
db.run("UPDATE dispatches SET outcome = ?, closed_at = ? WHERE id = 1", ["silent", process.env.LAWMAN_NOW]);
db.close();`;
		command(
			configs("main"),
			"identity",
			`${process.execPath} -e '${closer}' > /dev/null\necho ${ACTING}`,
		);
		const r = start("investigation");
		expect(lines(r.out).slice(-3)).toEqual([
			"ended silent",
			"report No order.",
			END,
		]);
		expect(rows("SELECT outcome, dispatch FROM ticks")).toEqual([
			{ outcome: "silent", dispatch: null },
		]);
		expect(orders()).toEqual([{ id: 1, taken_at: null, outcome: "silent" }]);
	});
});

describe("an order the start cannot take", () => {
	test.each([
		["another role's order", { role: "court" }],
		["a closed order", { outcome: "silent" }],
	])("%s prints one line and starts no tick", (_, f) => {
		setUp();
		const { role = "investigation", ...rest } = f as { role?: string };
		seed((d) => order(d, "main", role, { issue: 3, ...rest }));
		expect(start("investigation")).toMatchObject({
			code: 0,
			out: "order 1 untakeable\n",
		});
		expect(ticks()).toEqual([]);
	});

	test("a taken order is started like an untaken one", () => {
		setUp();
		seed((d) => order(d, "main", "investigation", { issue: 3, takenAt: BASE }));
		CASES.investigation?.setup();
		const r = start("investigation");
		expect(r.code).toBe(0);
		expect(r.out).not.toContain("untakeable");
		expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
		expect(ticks()[0]).toMatchObject({
			role: "investigation",
			dispatch: 1,
			outcome: null,
		});
	});

	test("a department of - skips the page for the defender", () => {
		setUp();
		orderOf("defender", { issue: 3 });
		host({
			issues: {
				3: {
					body: [leadIn("-", "response-unit")],
					comments: [caseMark(), charge()].map((b, i) => [T(10 + i), b]),
				},
			},
		});
		const r = start("defender");
		expect(r.out).toContain("need=defender ");
		expect(r.out).toContain(" department=- ");
		expect(r.out).not.toContain("\ndepartment ");
		expect(skeleton(r.out)).not.toContain("~department");
	});
});

describe("the law folder at the start", () => {
	test("without a law-version command the role reads the facts: self law-version comes first", () => {
		setUp();
		rmSync(join(shared(), "law-version"));
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		const r = start("investigation");
		const selfs = lines(r.out).filter((l) => l.startsWith("self "));
		expect(selfs[0]).toBe("self law-version");
		expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
		expect(ticks()[0]).toMatchObject({ outcome: null });
	});

	test("a law-version command that fails gives the self step, as an absent one does", () => {
		setUp();
		command(shared(), "law-version", "exit 1");
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		const r = start("investigation");
		expect(lines(r.out).filter((l) => l.startsWith("self "))[0]).toBe(
			"self law-version",
		);
		expect(r.out).not.toContain("stopped-law-drift");
		expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
		expect(ticks()[0]).toMatchObject({ outcome: null, precinct: "main" });
	});

	test("wake, the start and tick input run law-version and nothing else of the installation", () => {
		setUp();
		for (const op of ["release", "verify"])
			command(shared(), op, recording("true"));
		command(
			shared(),
			"law-version",
			recording(`printf 'revision=${LAW_COMMIT}\\nchanged=no\\ntag=\\n'`),
		);
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		const records = () =>
			existsSync(join(shared(), RECORDS))
				? readFileSync(join(shared(), RECORDS), "utf8")
						.trim()
						.split("\n")
						.map((p) => basename(p))
				: [];
		expect(call(BASE, ["wake", "--role", "investigation"]).out).toStartWith(
			"lawman input ",
		);
		expect(records()).toEqual([]);
		start("investigation");
		expect(records()).toEqual(["law-version"]);
		input("1");
		expect(records()).toEqual(["law-version"]);
	});

	test("a drift stops the start before any host operation runs", () => {
		setUp();
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		for (const op of ["identity", "fetch", "issues", "pulls", "files", "file"])
			command(configs("main"), op, recording("true"));
		lawVersion("2".repeat(40));
		expect(lines(start("investigation").out)).toContainEqual(
			expect.stringMatching(/^ended stopped-/),
		);
		expect(existsSync(join(configs("main"), RECORDS))).toBe(false);
		expect(orders()).toEqual([{ id: 1, taken_at: null, outcome: null }]);
	});
});

const OPERATIONS: [string, string, string][] = [
	["identity", "investigation", "identity"],
	["fetch", "investigation", "fetch"],
	["issues", "investigation", "issues"],
	["files", "investigation", "constitution"],
	["file", "investigation", "constitution"],
];

describe("an operation that is empty or fails", () => {
	test.each(OPERATIONS)(
		"%s gives the lines of run and a self step",
		(operation, role, step) => {
			for (const failing of [false, true]) {
				setUp();
				orderOf(role, { issue: 3 });
				CASES[role]?.setup();
				if (failing)
					command(configs("main"), operation, "echo broken >&2\nexit 1");
				else rmSync(join(configs("main"), operation));
				const r = start(role);
				expect(r.code).toBe(0);
				const own = lines(r.out);
				if (failing) {
					expect(own).toContain(`${operation} failed reason=exit`);
					expect(r.out).toContain("\n~~~error\nbroken\n~~~\n");
				} else
					expect(
						own.some((l) =>
							l.startsWith(`${operation} empty: do it yourself: `),
						),
					).toBe(true);
				// a missing or failing command is the role's step, sync commands included
				expect(own).toContain(`self ${step}`);
				rmSync(dir, { recursive: true, force: true });
				mkdirSync(dir);
			}
		},
	);

	test("the alarms of a start read only the cache it refreshed: a pull request merged since the last sync raises none, a new decision of another precinct is not printed", () => {
		setUp();
		seed((d) => precinct(d, "other"));
		// the cache holds a handed pull request with finished work, which the host no longer lists
		put({ 4: handed(7) });
		cachePull("main", 7, [4], "up", "ready");
		// the cache of another precinct holds a new decision
		put({ 3: handed(1) }, "other");
		cachePull("other", 1, [3], "waiting");
		orderOf("investigation", { issue: 3 });
		host({ issues: { 3: withLead("fixtures"), 4: handed(7) } });
		const r = start("investigation");
		expect(r.out).not.toContain("ALARM");
		expect(rows("SELECT kind FROM alarms")).toEqual([]);
		expect(rows("SELECT number FROM pulls WHERE precinct = 'main'")).toEqual(
			[],
		);
	});

	test("tick input after a self sync that the model left undone prints an unsynced line for it", () => {
		setUp();
		orderOf("investigation", { issue: 3 });
		CASES.investigation?.setup();
		for (const op of SYNCED) rmSync(join(configs("main"), op));
		expect(lines(start("investigation").out)).toEqual(
			expect.arrayContaining(["self issues", "self pulls"]),
		);
		put({ 3: withLead("fixtures") });
		const own = lines(input("1").out);
		expect(own).toContain("unsynced main pulls synced=never");
		expect(own.some((l) => l.startsWith("unsynced main issues"))).toBe(false);
		expect(own.indexOf("unsynced main pulls synced=never")).toBeLessThan(
			own.findIndex((l) => l.startsWith("need=")),
		);
	});

	test("an empty fetch stops before the stage, and tick input then prints the stage, the texts and the page steps", () => {
		setUp();
		orderOf("defender", { issue: 3 });
		CASES.defender?.setup();
		rmSync(join(configs("main"), "fetch"));
		const r = start("defender");
		expect(skeleton(r.out)).toEqual([
			HEAD("defender"),
			...RAN(),
			...ORDER(),
			expect.stringMatching(/^fetch empty: do it yourself: /),
			...SYNCED,
			"self fetch",
			END,
		]);
		expect(ticks()[0]?.parts).toBeNull();
		const again = input("1");
		expect(skeleton(again.out)).toEqual([
			HEAD("defender"),
			"language=en",
			TREE(),
			CONSENT,
			"need=defender",
			REBUILT("--issue 3"),
			...ISSUE_TEXT,
			"comment at=2026-10-14T10:00:00Z",
			"~comment",
			"comment at=2026-10-14T11:00:00Z",
			"~comment",
			"self constitution",
			"self department fixtures",
			"self precedents .lawman/precedents/",
			END,
		]);
		expect(input("1", "--part", "1").out).toBe(again.out);
	});

	test("a cache that cannot give the stage stands as the self step stage, and tick input repeats it", () => {
		setUp();
		orderOf("investigation", { issue: 9 });
		host();
		const r = start("investigation");
		expect(r.code).toBe(0);
		expect(lines(r.out).slice(-2)).toEqual(["self stage", END]);
		expect(ticks()[0]).toMatchObject({ outcome: null });
		expect(lines(input("1").out)).toContain("self stage");
	});

	test("an empty files never moves on to the installation's page", () => {
		setUp();
		orderOf("patrol", { department: "fixtures" });
		host();
		mkdirSync(join(dir, "departments"));
		writeFileSync(
			join(dir, "departments", "fixtures.md"),
			departmentPage("fixtures"),
		);
		rmSync(join(configs("main"), "files"));
		const r = start("patrol");
		expect(lines(r.out).slice(-4)).toEqual([
			"self constitution",
			"self department fixtures",
			"self precedents .lawman/precedents/",
			END,
		]);
		expect(r.out).not.toContain("place=");
	});

	test("a failed page read stands as a self step and moves on to no other place", () => {
		setUp();
		orderOf("patrol", { department: "fixtures" });
		host({
			tree: {
				"LAWMAN.md": CONSTITUTION,
				".lawman/departments/fixtures.md": departmentPage("fixtures"),
			},
		});
		command(
			configs("main"),
			"file",
			`case "$2" in LAWMAN.md) cat "tree/$2";; *) exit 1;; esac`,
		);
		const r = start("patrol");
		expect(lines(r.out).slice(-2)).toEqual(["self department fixtures", END]);
		expect(r.out).not.toContain("place=");
	});
});

describe("a patrol order whose page needs a judging document", () => {
	const REQUIRING = departmentPage("abstraction").replace(
		"## Judged by\n\nThe role",
		"## Judged by\n\nRequired: the role",
	);
	const tree = (extra: Record<string, string> = {}) => ({
		tree: {
			"LAWMAN.md": CONSTITUTION,
			".lawman/departments/abstraction.md": REQUIRING,
			...extra,
		},
	});

	test("the constitution names no document in the tree: the tick ends silent and closes the order", () => {
		setUp();
		orderOf("patrol", { department: "abstraction" });
		host(tree());
		const r = start("patrol");
		expect(lines(r.out).slice(-3)).toEqual([
			"ended silent",
			"report Order not needed: department abstraction needs a judging document that the constitution does not name",
			END,
		]);
		expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: "silent" }]);
		expect(ticks()[0]).toMatchObject({ outcome: "silent", parts: null });
	});

	test("the tree holds the document: the tick goes on", () => {
		setUp();
		orderOf("patrol", { department: "abstraction" });
		host(tree({ "docs/review/abstractions.md": "# Abstractions\n" }));
		const r = start("patrol");
		expect(lines(r.out)).not.toContain("ended silent");
		expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
	});

	test("without the file list the role checks by words and the tick goes on", () => {
		setUp();
		orderOf("patrol", { department: "abstraction" });
		host(tree());
		rmSync(join(configs("main"), "files"));
		const r = start("patrol");
		expect(lines(r.out)).toContain("self constitution");
		expect(lines(r.out)).not.toContain("ended silent");
		expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
	});

	test.each([
		["defender", [caseMark(), charge()]],
		["court", [caseMark(), charge(), defence()]],
	] as const)(
		"a %s order of such a department goes on: the check is patrol's",
		(role, marks) => {
			setUp();
			orderOf(role, { issue: 3 });
			host({ ...tree(), issues: { 3: withLead("abstraction", ...marks) } });
			const r = start(role);
			expect(lines(r.out)).not.toContain("ended silent");
			expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
		},
	);

	test("with the file list and the constitution left to the role, the tick goes on", () => {
		setUp();
		orderOf("patrol", { department: "abstraction" });
		host(tree());
		rmSync(join(configs("main"), "file"));
		const r = start("patrol");
		expect(lines(r.out)).toContain("self constitution");
		expect(lines(r.out)).not.toContain("ended silent");
		expect(orders()).toEqual([{ id: 1, taken_at: BASE, outcome: null }]);
	});
});

describe("a department outside its class in tick input", () => {
	test("gives the self step without the name", () => {
		setUp();
		seed((d) => order(d, "main", "patrol", { department: "Bad" }));
		host();
		rmSync(join(configs("main"), "fetch"));
		expect(lines(start("patrol").out).slice(-2)).toEqual(["self fetch", END]);
		const r = input("1");
		expect(r.code).toBe(0);
		expect(lines(r.out).slice(-4)).toEqual([
			"self constitution",
			"self department",
			"self precedents .lawman/precedents/",
			END,
		]);
		expect(r.out).not.toContain("Bad");
	});
});

describe("the link of the case", () => {
	// the host's own address for an issue or a pull request, written into the command's output
	const withUrl = (file: string, list: string, url: (n: number) => string) => {
		const path = join(configs("main"), file);
		const form = JSON.parse(readFileSync(path, "utf8"));
		for (const e of form[list]) e.url = url(e.number);
		writeFileSync(path, JSON.stringify(form));
	};

	test("an issue role gets a link line right after the stage line, and the same line at tick input", () => {
		setUp();
		orderOf("investigation", { issue: 3 });
		host({ issues: { 3: withLead("fixtures") } });
		withUrl(
			"issues.json",
			"issues",
			(n) => `https://git.example/o/main/issues/${n}`,
		);
		const r = lines(start("investigation").out);
		const at = r.findIndex((l) => l.startsWith("need="));
		expect(r[at + 1]).toBe("link main#3 https://git.example/o/main/issues/3");
		expect(lines(input("1").out)).toContain(
			"link main#3 https://git.example/o/main/issues/3",
		);
	});

	test("a pull request role gets the link of its pull request", () => {
		setUp();
		orderOf("spec-writer", { issue: 7 });
		host({
			issues: { 3: handed(7) },
			pulls: [{ number: 7, author: ACTING, closes: [3] }],
		});
		withUrl(
			"pulls.json",
			"pulls",
			(n) => `https://git.example/o/main/pull/${n}`,
		);
		expect(lines(start("spec-writer").out)).toContain(
			"link main#7 https://git.example/o/main/pull/7",
		);
	});
});

const OTHER = "fedcba9876543210fedcba9876543210fedcba98";
// the lines of the fence of the relations
const relationLines = (out: string) =>
	/^(~+)relations\n([\s\S]*?)\n?\1$/m.exec(out)?.[2]?.split("\n") ?? [];

describe("the relations of the tick group", () => {
	// the fetched revision is another than the sha of the case, so each role's ref shows
	const READ: [string, string, string][] = [
		["investigation", "issue 3", OTHER],
		["prosecutor", "issue 3", SHA],
		["defender", "issue 3", SHA],
		["court", "issue 3", SHA],
		["clerk", "issue 3", OTHER],
		["spec-writer", "pull 7", OTHER],
		["executor", "pull 7", OTHER],
	];
	test.each(READ)(
		"%s reads %s at its ref and the fetched revision as the tip",
		(role, work, ref) => {
			const c = CASES[role] as Case;
			setUp();
			orderOf(role, c.order);
			c.setup();
			command(configs("main"), "fetch", `echo ${OTHER}`);
			const r = start(role);
			expect(lines(r.out)).toContain(
				`relations work=${work} ref=${ref} tip=${OTHER}`,
			);
		},
	);

	test("a case without a sha is read at the fetched revision", () => {
		setUp();
		orderOf("prosecutor", { issue: 3 });
		host({
			issues: { 3: withLead("fixtures", mark("investigation", "case")) },
		});
		command(configs("main"), "fetch", `echo ${OTHER}`);
		const r = start("prosecutor");
		expect(lines(r.out)).toContain(
			`relations work=issue 3 ref=${OTHER} tip=${OTHER}`,
		);
	});

	test("patrol, the response unit and oversight get no block", () => {
		for (const role of ["patrol", "response-unit", "oversight"]) {
			rmSync(dir, { recursive: true, force: true });
			mkdirSync(dir);
			const c = CASES[role] as Case;
			setUp();
			orderOf(role, c.order);
			c.setup();
			expect(start(role).out).not.toContain("relations");
		}
	});

	test("the clerk's block has no ruling line, and the block of another role has one", () => {
		const acquitted = ruled(acquittal);
		const startAs = (role: string, own: Spec) => {
			rmSync(dir, { recursive: true, force: true });
			mkdirSync(dir);
			setUp();
			orderOf(role, { issue: 3 });
			host({ issues: { 3: own, 5: acquitted } });
			return start(role).out;
		};
		const judge = relationLines(startAs("investigation", withLead("fixtures")));
		expect(judge).toContainEqual(
			expect.stringMatching(/^ruling 5 kind=acquittal /),
		);
		const clerk = startAs("clerk", convicted("P2"));
		expect(clerk).toContain("\nneed=clerk ");
		expect(relationLines(clerk).filter((l) => l.startsWith("case "))).toEqual([
			expect.stringMatching(/^case 5 /),
		]);
		expect(relationLines(clerk).some((l) => l.startsWith("ruling "))).toBe(
			false,
		);
	});

	test("a pull request role's rebuilt group names the pull request", () => {
		setUp();
		orderOf("spec-writer", { issue: 7 });
		CASES["spec-writer"]?.setup();
		rmSync(join(configs("main"), "fetch"));
		start("spec-writer");
		expect(lines(input("1").out)).toContain(REBUILT("--pull 7"));
	});
});

describe("tick input after a self step", () => {
	test("--part 1 builds and stores the group like the form without a part, and a later part comes from the stored group", () => {
		setUp();
		orderOf("investigation", { issue: 3 });
		host({ issues: { 3: withLead("fixtures", caseMark()) } });
		rmSync(join(configs("main"), "issues"));
		start("investigation");
		put({ 3: withLead("fixtures", caseMark()) });
		const first = input("1", "--part", "1");
		expect(first.code).toBe(0);
		expect(first.out).toStartWith(`${HEAD("investigation")}\n`);
		expect(input("1", "--part", "1")).toEqual(first);
		expect(input("1", "--part", "2").err).toContain("there is 1 part");
	});
});

describe("tick input usage", () => {
	test("an unknown tick, an ended tick, a tick without an order and a part outside the group exit 1", () => {
		setUp();
		expect(input("1").code).toBe(1);
		seed((d) => {
			d.run(
				"INSERT INTO ticks (role, started_at, ended_at, outcome) VALUES ('court', ?, ?, 'silent')",
				[BASE, BASE],
			);
			d.run("INSERT INTO ticks (role, started_at) VALUES ('court', ?)", [BASE]);
		});
		for (const args of [
			["1"],
			["2", "--part", "1"],
			["x"],
			["2", "--part", "0"],
			[],
		])
			expect([args, input(...args).code]).toEqual([args, 1]);
		expect(input("2", "--part", "1").err).toContain("has no order or input");
	});

	test("tick start with an order checks its arguments", () => {
		setUp();
		for (const args of [
			["--role", "investigation", "--order", "0"],
			["--role", "investigation", "--order"],
			["--role", "Bad", "--order", "1"],
			["--role", "judge", "--order", "1"],
			["--role", "constructor", "--order", "1"],
		])
			expect([args, call(BASE, ["tick", "start", ...args]).code]).toEqual([
				args,
				1,
			]);
	});

	test("an input_chars outside the class exits 1 before a tick starts", () => {
		setUp(`${CONFIG}input_chars: -5\n`);
		orderOf("investigation", { issue: 3 });
		expect(start("investigation")).toMatchObject({ code: 1, out: "" });
		expect(ticks()).toEqual([]);
	});
});

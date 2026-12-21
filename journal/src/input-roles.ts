import type { TextKind } from "./cache-text";

// The blocks of each role's input: what its skill reads or runs at the start.
// A section is named by its heading without the # signs. INTRO is the text
// before the first second-level heading, WHOLE the whole file. The sections of
// a file stand in the order of the document, so a missing one keeps its place.

export const INTRO = "intro";
export const WHOLE = "";
type Read = [file: string, sections: string[]];
type StageKind = "case" | "intake" | "pull";
// the fields a stale rule reads from a stage function's structure
export type StageFields = { need: string; state: string };

export type RoleInput = {
	law: Read[];
	// what an order names: an issue, a pull request, a department, or nothing for a visit
	number: "issue" | "pull" | "department" | "visit";
	stage: StageKind | null;
	// absent for a role without a stage
	stale?: (s: StageFields) => boolean;
	constitution: boolean;
	department: "order" | "stage" | null;
	// whose department picks the precedents: all of them, the order's, the stage's, or none
	precedents: "all" | "order" | "stage" | null;
	// the dismissals among its precedents: those that still apply (a dismissal whose issue
	// is open or fixed is left out), all with their status, or none
	dismissals: "applying" | "status" | null;
	// the relations block: the revision it reads at, the fetched one or the case's own,
	// and whether it has the rulings and the specs; null for a role without a block
	relations: { ref: "fetched" | "case"; rulings: boolean } | null;
	texts: TextKind[];
};

export const HARNESS_SECTIONS = ["Commands in scheduled runs", "Silence"];

// sections of the installation's host.md, and the roles that commit and push
export const HOST_SECTIONS = ["Commit and publish"];
export const HOST_READERS = ["clerk", "executor"];

export const DUTY_DESK = "duty-desk";

// the eleven roles; the first nine hold a case or a pull, oversight a visit, the duty desk wakes them
const WORKING_ROLES = [
	"patrol",
	"response-unit",
	"investigation",
	"prosecutor",
	"defender",
	"court",
	"clerk",
	"spec-writer",
	"executor",
	"oversight",
];
const LAW_ROLES = [...WORKING_ROLES, DUTY_DESK];

// The sections of LAW.md in the order of the document, each with the roles that
// read it. A role reads a section when its skill names the section or one of
// its steps does what the section governs.
type LawRow = [section: string, readers: string[]];

// a row that names a role this list lacks is a typo, so building the map stops
export function lawMap(rows: LawRow[]): LawRow[] {
	for (const [section, readers] of rows)
		for (const reader of readers)
			if (!LAW_ROLES.includes(reader))
				throw new Error(
					`LAW.md section ${JSON.stringify(section)} names ${JSON.stringify(reader)}, which is not a role; the roles are ${LAW_ROLES.join(", ")}`,
				);
	return rows;
}

const WORKING = WORKING_ROLES;
const WITHOUT_CLERK = WORKING.filter((r) => r !== "clerk");

// a row with no reader is a section that the journal acts on itself
export const LAW_MAP = lawMap([
	[INTRO, WORKING],
	["Terms", WORKING],
	["Role duty desk", []],
	["Role patrol", ["patrol"]],
	["Role response unit", ["response-unit"]],
	["Role investigation", ["investigation"]],
	["Role prosecutor", ["prosecutor"]],
	["Role defender", ["defender"]],
	["Role court", ["court"]],
	["Role clerk", ["clerk"]],
	["Role spec writer", ["spec-writer"]],
	["Role executor", ["executor"]],
	["Role oversight", ["oversight"]],
	["Silence is the default", LAW_ROLES],
	["Writing", LAW_ROLES],
	["The lead body", ["patrol", "response-unit", "oversight"]],
	[
		"Exhibits",
		[
			"patrol",
			"response-unit",
			"investigation",
			"prosecutor",
			"defender",
			"court",
			"spec-writer",
			"oversight",
		],
	],
	["Third-party text", WORKING],
	["Execution", WORKING],
	["Sources", ["patrol", "investigation", "prosecutor", "defender", "court"]],
	[
		"Recorded reasons",
		["patrol", "response-unit", "prosecutor", "defender", "court"],
	],
	["Requirement parts", ["prosecutor", "defender", "court"]],
	["The approved spec", ["executor"]],
	["Texts of the precinct", WITHOUT_CLERK],
	["Precedents", WITHOUT_CLERK],
	["One tick, one case, exit", WORKING],
	[
		"Alarms a role prints",
		[
			"patrol",
			"response-unit",
			"investigation",
			"prosecutor",
			"defender",
			"court",
			"clerk",
			"oversight",
		],
	],
	["Alarms the journal computes", ["oversight"]],
	[
		"Returns instead of stops",
		["patrol", "investigation", "prosecutor", "defender", "court"],
	],
	["Write discipline", WORKING],
	["Dedupe", ["patrol", "oversight"]],
	["Closure classes", ["prosecutor", "defender", "court", "clerk"]],
	["Pairs", ["clerk"]],
	["Votes and work", ["clerk", "spec-writer", "executor"]],
	["The cap table", ["patrol"]],
	["Five-part report", ["patrol"]],
	["Oversight report", ["oversight"]],
	["Three-line report", WORKING.filter((r) => r !== "patrol")],
	["Journal exit codes", WORKING],
	["The leak rule", WORKING],
	["Hard constraints", WORKING],
]);

export function lawSections(role: string): string[] {
	if (!LAW_ROLES.includes(role))
		throw new Error(
			`${JSON.stringify(role)} is not a role; the roles are ${LAW_ROLES.join(", ")}`,
		);
	return LAW_MAP.filter(([, readers]) => readers.includes(role)).map(
		([section]) => section,
	);
}

// the sections of tick.md in the order of the document
export const TICK_ORDER = [
	INTRO,
	"Parts",
	"The session",
	"One end",
	"Sync the law",
	"Sync the law with an older journal",
	"Working rules",
	"Reading without a worktree",
	"The judging roles",
	"Reading with a worktree",
	"Instructions and evidence",
	"Fetch the precinct",
	"Sync the tracker",
	"Sync the pull requests",
	"Read the relations",
	"Read the stage",
	"Check the decider",
	"Read the pull stage",
	"Check the intake order",
	"Check the constitution",
	"Resolve the department page",
	"File a lead",
	"Write a comment",
	"Close the issue",
	"End the tick",
	"Alarm",
];
const EVERY_ROLE = [
	INTRO,
	"Parts",
	"The session",
	"One end",
	"Sync the law",
	"Working rules",
	"Instructions and evidence",
	"Fetch the precinct",
	"Sync the tracker",
	"Sync the pull requests",
	"Read the relations",
	"End the tick",
];

const law = (role: string, tick: string[], extra: Read[] = []): Read[] => [
	["LAW.md", lawSections(role)],
	[
		"tick.md",
		TICK_ORDER.filter((s) => EVERY_ROLE.includes(s) || tick.includes(s)),
	],
	...extra,
];

// The sections of exhibits.md that every run of the judging roles applies. A role
// reads the others itself, when a case needs them. The link check counts those as read.
const EXHIBITS: Read = [
	"exhibits.md",
	[INTRO, "Read numbered lines", "Quote a claim of absence"],
];
// the sections behind the step that writes a lead marker
const LEAD_MARKERS: Read = [
	"markers.md",
	["Line shape", "Fields", "The `id` value", "Defined markers"],
];
const ON_CASE: Read[] = [
	[
		"exhibits.md",
		["Follow a missing path", "Run a source", "Source values", "Ask an expert"],
	],
];
export const SELF_READS: Record<string, Read[]> = {
	patrol: [["exhibits.md", [WHOLE]]],
	investigation: [["exhibits.md", [WHOLE]]],
	prosecutor: ON_CASE,
	defender: ON_CASE,
	court: ON_CASE,
};

const closed = (s: StageFields) => s.state === "CLOSED";
const notOpen = (s: StageFields) => s.state !== "OPEN";
const needNot = (need: string) => (s: StageFields) => s.need !== need;
const either =
	(...rules: ((s: StageFields) => boolean)[]) =>
	(s: StageFields) =>
		rules.some((rule) => rule(s));

const CASE_STEPS = [
	"Read the stage",
	"Check the constitution",
	"Write a comment",
	"Alarm",
];
const CLOSING_STEPS = [
	...CASE_STEPS,
	"Reading without a worktree",
	"Close the issue",
];
const JUDGING_STEPS = [
	...CLOSING_STEPS,
	"Resolve the department page",
	"The judging roles",
];
const PULL_STEPS = [
	"Read the pull stage",
	"Check the constitution",
	"Write a comment",
];

type Shared = Omit<RoleInput, "law" | "stale">;
const ISSUE_ROLE: Shared = {
	number: "issue",
	stage: "case",
	constitution: true,
	department: null,
	precedents: "all",
	dismissals: "status",
	relations: { ref: "fetched", rulings: true },
	texts: ["issue"],
};
const PULL_ROLE: Shared = {
	number: "pull",
	stage: "pull",
	constitution: true,
	department: null,
	precedents: "all",
	dismissals: "status",
	relations: { ref: "fetched", rulings: true },
	texts: ["pull"],
};

export const ROLES: Record<string, RoleInput> = {
	patrol: {
		law: law(
			"patrol",
			[
				"Reading with a worktree",
				"Check the constitution",
				"Resolve the department page",
				"File a lead",
				"Alarm",
			],
			[LEAD_MARKERS, ["departments.md", [WHOLE]]],
		),
		number: "department",
		stage: null,
		constitution: true,
		department: "order",
		precedents: "order",
		dismissals: "applying",
		relations: null,
		texts: [],
	},
	"response-unit": {
		...ISSUE_ROLE,
		law: law(
			"response-unit",
			[
				"Check the intake order",
				"Check the constitution",
				"Reading without a worktree",
				"Write a comment",
				"Alarm",
			],
			[["markers.md", ["The `id` value"]]],
		),
		stage: "intake",
		stale: either((s) => s.need === "none", closed),
		precedents: "stage",
		dismissals: "applying",
		relations: null,
	},
	investigation: {
		...ISSUE_ROLE,
		law: law(
			"investigation",
			[...CASE_STEPS, "Resolve the department page"],
			[["markers.md", ["Defined markers"]]],
		),
		stale: either(needNot("investigation"), closed),
		precedents: "stage",
	},
	prosecutor: {
		...ISSUE_ROLE,
		law: law("prosecutor", JUDGING_STEPS, [EXHIBITS]),
		relations: { ref: "case", rulings: true },
		stale: either(needNot("prosecutor"), closed),
	},
	defender: {
		...ISSUE_ROLE,
		law: law("defender", JUDGING_STEPS, [EXHIBITS]),
		relations: { ref: "case", rulings: true },
		stale: either(needNot("defender"), notOpen),
		department: "stage",
	},
	court: {
		...ISSUE_ROLE,
		law: law("court", JUDGING_STEPS, [
			["markers.md", ["Defined markers", "Precedent"]],
			EXHIBITS,
		]),
		relations: { ref: "case", rulings: true },
		stale: either(needNot("court"), notOpen),
		department: "stage",
	},
	clerk: {
		...ISSUE_ROLE,
		law: law("clerk", [
			"Read the stage",
			"Check the decider",
			"Write a comment",
			"Close the issue",
			"Alarm",
		]),
		stale: needNot("clerk"),
		constitution: false,
		precedents: null,
		dismissals: null,
		relations: { ref: "fetched", rulings: false },
		texts: ["issue", "pull"],
	},
	"spec-writer": {
		...PULL_ROLE,
		law: law(
			"spec-writer",
			[...PULL_STEPS, "Reading without a worktree"],
			[["markers.md", ["Defined markers"]]],
		),
		stale: needNot("spec-writer"),
	},
	executor: {
		...PULL_ROLE,
		law: law("executor", PULL_STEPS),
		stale: needNot("executor"),
	},
	oversight: {
		law: law(
			"oversight",
			[
				"Reading with a worktree",
				"Check the constitution",
				"File a lead",
				"Alarm",
			],
			[LEAD_MARKERS],
		),
		number: "visit",
		stage: null,
		constitution: true,
		department: null,
		precedents: "all",
		dismissals: "applying",
		relations: null,
		texts: [],
	},
};

const DUTY_DESK_LAW: Read[] = [
	["LAW.md", lawSections(DUTY_DESK)],
	[
		"tick.md",
		[
			INTRO,
			"Parts",
			"Sync the law",
			"Fetch the precinct",
			"Sync the tracker",
			"Sync the pull requests",
		],
	],
];

export const lawOf = (role: string): Read[] =>
	role === DUTY_DESK ? DUTY_DESK_LAW : (inputOf(role)?.law ?? []);

// an own key only, so a role named like an object member has no input
export const inputOf = (role: string): RoleInput | undefined =>
	Object.hasOwn(ROLES, role) ? ROLES[role] : undefined;

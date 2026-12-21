import type { Database } from "bun:sqlite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { CaseMarker } from "./cases";
import { issues, markers as markersTable, pulls } from "./schema";

// traced: the body carries a trace of a role
export type CachedPull = {
	number: number;
	issues: number[];
	traced: boolean;
};
export type Job =
	| "state"
	| "reopen-issue"
	| "adopt"
	| "brief"
	| "settle"
	| "open"
	| "precedent"
	| "decision"
	| "-";
export type Action = "close-pull" | "reopen" | "open" | "kept" | "-";
export type ClerkCase = {
	priority: string;
	job: Job;
	action: Action;
	pull: string;
	sources: string;
	branch: string;
};
export type ClerkInput = {
	issue: number;
	state: string;
	markers: CaseMarker[];
	pulls: CachedPull[];
	isClosed: (issue: number) => boolean;
	ruling: CaseMarker | undefined;
	// whether the ruling holds a Precedent line other than none, read only when needed
	holdsPrecedent: () => boolean;
	// whether the close of the issue leaves a dismissal, read only when needed
	dismissible: () => boolean;
	// the clerk markers of the other issues of the precinct, read only when needed
	others: () => Map<number, CaseMarker[]>;
};

const PAIR_STAGES = ["handed", "shut", "settled", "kept"];
const ISSUE_STATES = ["open", "closed"];
const ANSWERS = ["entry", "no-entry"];
const DECISION_STAGES = ["entry", "final", "kept"];
const POSITIVE = /^[1-9][0-9]*$/;
const PRIORITY = /^P[0-3]$/;
export const DEFAULT_PRIORITY = "P2";
const NONE = "-";

const byOrd = (a: CaseMarker, b: CaseMarker) => (a.ord < b.ord ? -1 : 1);

const isPairMarker = (m: CaseMarker) =>
	m.role === "clerk" &&
	PAIR_STAGES.includes(m.stage) &&
	POSITIVE.test(m.fields.pull ?? "") &&
	ISSUE_STATES.includes(m.fields.issue ?? "");

// the pair markers of an issue, oldest first
const pairMarkers = (markers: CaseMarker[]) =>
	markers.filter(isPairMarker).sort(byOrd);

export const hasPair = (markers: CaseMarker[]) => markers.some(isPairMarker);

// the precedent pull requests of an issue whose newest entry, final or kept marker is entry, ascending
export function awaitingDecision(markers: CaseMarker[]): number[] {
	const newest = new Map<string, CaseMarker>();
	for (const m of [...markers].sort(byOrd))
		if (
			m.role === "clerk" &&
			DECISION_STAGES.includes(m.stage) &&
			// a kept marker that carries an issue is a pair marker
			(m.stage !== "kept" || m.fields.issue === undefined) &&
			POSITIVE.test(m.fields.pull ?? "")
		)
			newest.set(m.fields.pull ?? "", m);
	return [...newest]
		.filter(([, m]) => m.stage === "entry")
		.map(([pull]) => Number(pull))
		.sort((a, b) => a - b);
}

export function priorityOf(markers: CaseMarker[]): string {
	const newest = markers
		.filter((m) => m.role === "court" && m.stage === "conviction")
		.sort(byOrd)
		.at(-1);
	const value = newest?.fields.priority ?? "";
	return PRIORITY.test(value) ? value : DEFAULT_PRIORITY;
}

// a kept marker leaves the pair as it was: its base is the stage before it
function baseOf(pairs: CaseMarker[]): string | undefined {
	const k = pairs.at(-1);
	if (k === undefined || k.stage !== "kept") return k?.stage;
	return (
		pairs.filter((m) => m.stage !== "kept" && m.ord < k.ord).at(-1)?.stage ??
		"kept"
	);
}

// the pull request and the base of an issue's newest pair marker
export function pairOf(markers: CaseMarker[]) {
	const pairs = pairMarkers(markers);
	return { pull: pairs.at(-1)?.fields.pull, base: baseOf(pairs) };
}

function stateAction(
	base: string | undefined,
	closed: boolean,
	closePull: boolean,
): Action {
	if (base === "handed" && closed) return closePull ? "close-pull" : "kept";
	if (base === "shut" && !closed) return "reopen";
	if (base === "settled" && !closed) return "open";
	return "kept";
}

// the owner's pull requests have no trace and are no pair's; the clerk only briefs them
const ownersOf = (i: ClerkInput, k: CaseMarker | undefined) =>
	i.pulls.filter(
		(p) =>
			!p.traced &&
			p.number !== Number(k?.fields.pull) &&
			p.issues.includes(i.issue),
	);

type Row = { job: Job; action: Action; pull?: string };
const job = (j: Job, action: Action = NONE): Row => ({ job: j, action });
const NO_JOB = job(NONE);

function tableRow(
	i: ClerkInput,
	k: CaseMarker | undefined,
	base: string | undefined,
	pull: CachedPull | undefined,
): Row {
	const open = i.state === "OPEN";
	const points = pull !== undefined && Number(k?.fields.pull) === pull.number;
	if (pull !== undefined && base === "shut" && points)
		return job("reopen-issue");
	if (pull !== undefined && !points && open) return job("adopt");
	const owners = ownersOf(i, k);
	const ruling = i.ruling;
	const unbriefed =
		ruling && owners.find((p) => !briefed(i.markers, p.number, ruling.ord));
	if (unbriefed) return { ...job("brief"), pull: String(unbriefed.number) };
	if (pull === undefined && base === "handed") return job("settle");
	const decided = awaitingDecision(i.markers).find(
		(m) => !i.pulls.some((p) => p.number === m),
	);
	if (decided !== undefined)
		return { ...job("decision"), pull: String(decided) };
	if (i.ruling === undefined && open) return NO_JOB;
	if (
		i.ruling?.stage === "conviction" &&
		k === undefined &&
		open &&
		owners.length === 0
	)
		return job("open");
	const due = precedentDue(i);
	if (!due.ruling && !due.dismissal) return NO_JOB;
	// the serializer would fill an absent pull from the pair marker
	return { ...job("precedent"), pull: NONE };
}

// whether the issue holds a brief marker for the pull request newer than the ruling
const briefed = (markers: CaseMarker[], pull: number, rulingOrd: string) =>
	markers.some(
		(m) =>
			m.role === "clerk" &&
			m.stage === "brief" &&
			m.fields.pull === String(pull) &&
			m.ord > rulingOrd,
	);

const answeredClerk = (m: CaseMarker) =>
	m.role === "clerk" && ANSWERS.includes(m.stage);

// whether the ruling's files are due, and whether a dismissal is due
export function precedentDue(i: ClerkInput) {
	const ruling =
		i.ruling !== undefined &&
		!i.markers.some((m) => answeredClerk(m) && m.ord > (i.ruling?.ord ?? "")) &&
		i.holdsPrecedent();
	const dismissal =
		i.state === "CLOSED" &&
		!i.markers.some((m) => answeredClerk(m) && m.fields.issue === "closed") &&
		i.dismissible();
	return { ruling, dismissal };
}

function rowOf(
	i: ClerkInput,
	k: CaseMarker | undefined,
	base: string | undefined,
	pull: CachedPull | undefined,
): Row {
	const closed = i.state === "CLOSED";
	// a settled or shut marker expects a closed issue: an open one under it is a reopen, whatever its issue field says
	const gone = k?.stage === "settled" || k?.stage === "shut";
	if (
		k !== undefined &&
		(k.fields.issue !== i.state.toLowerCase() || (gone && !closed))
	) {
		const closePull =
			pull?.issues.includes(i.issue) === true && pull.issues.every(i.isClosed);
		const action = stateAction(base, closed, closePull);
		// the reopen waits while the owner's pull request closes the issue, and is carried once it is gone
		if (action !== "open" || ownersOf(i, k).length === 0)
			return job("state", action);
	}
	return tableRow(i, k, base, pull);
}

function branchOf(i: ClerkInput, pairs: CaseMarker[], row: Row) {
	if (row.job === "precedent") {
		const entries = i.markers.filter(
			(m) => m.role === "clerk" && m.stage === "entry",
		).length;
		return `lawman/precedent-${i.issue}-${entries + 1}`;
	}
	const opens =
		row.job === "open" || row.action === "open" || row.action === "reopen";
	if (!opens) return NONE;
	const used = new Set(pairs.map((m) => m.fields.pull)).size;
	return `lawman/execute-${i.issue}-${used + 1}`;
}

// issues whose newest pair marker names the pull request with the given base
function peersOf(i: ClerkInput, pull: string | undefined, base: string) {
	const all = new Map(i.others()).set(i.issue, i.markers);
	const peers = [...all]
		.filter(([, markers]) => {
			const pair = pairOf(markers);
			return pair.pull === pull && pair.base === base;
		})
		.map(([n]) => n)
		.sort((a, b) => a - b);
	return peers.join(",") || NONE;
}

// a pull request that left the cache still has sources: the issues marked with it
function sourcesOf(
	i: ClerkInput,
	row: Row,
	pull: CachedPull | undefined,
	k: CaseMarker | undefined,
) {
	if (row.job === "precedent" || row.job === "decision") return NONE;
	if (pull !== undefined) return pull.issues.join(",") || NONE;
	if (row.job === "settle") return peersOf(i, k?.fields.pull, "handed");
	if (row.action === "reopen") return peersOf(i, k?.fields.pull, "shut");
	return NONE;
}

export function clerkCase(i: ClerkInput): ClerkCase {
	const pairs = pairMarkers(i.markers);
	const k = pairs.at(-1);
	const named = i.pulls.find((p) => p.number === Number(k?.fields.pull));
	const pull =
		named ??
		i.pulls
			.filter((p) => p.traced && p.issues.includes(i.issue))
			.sort((a, b) => a.number - b.number)[0];
	const row = rowOf(i, k, baseOf(pairs), pull);
	const found = pull === undefined ? NONE : String(pull.number);
	return {
		priority: priorityOf(i.markers),
		...row,
		pull: row.pull ?? (row.job === "adopt" ? found : (k?.fields.pull ?? found)),
		sources: sourcesOf(i, row, pull, k),
		branch: branchOf(i, pairs, row),
	};
}

export function pullsOf(db: Database, precinct: string): CachedPull[] {
	return drizzle(db)
		.select({
			number: pulls.number,
			issues: pulls.issues,
			traced: pulls.traced,
		})
		.from(pulls)
		.where(eq(pulls.precinct, precinct))
		.all()
		.map((p) => ({
			number: p.number,
			issues: p.issues.split(",").filter(Boolean).map(Number),
			traced: p.traced === 1,
		}));
}

export const closedIn = (db: Database, precinct: string) => (issue: number) =>
	drizzle(db)
		.select({ state: issues.state })
		.from(issues)
		.where(and(eq(issues.precinct, precinct), eq(issues.issue, issue)))
		.get()?.state === "CLOSED";

export function clerkMarkersOf(db: Database, precinct: string) {
	const rows = drizzle(db)
		.select({
			issue: markersTable.issue,
			role: markersTable.role,
			stage: markersTable.stage,
			fields: markersTable.fields,
			ord: markersTable.ord,
		})
		.from(markersTable)
		.where(
			and(eq(markersTable.precinct, precinct), eq(markersTable.role, "clerk")),
		)
		.all();
	const byIssue = new Map<number, CaseMarker[]>();
	for (const { issue, fields, ...m } of rows)
		byIssue.set(issue, [
			...(byIssue.get(issue) ?? []),
			{ ...m, fields: JSON.parse(fields) as Record<string, string> },
		]);
	return byIssue;
}

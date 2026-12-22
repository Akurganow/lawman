import type { Database } from "bun:sqlite";
import { and, eq, param } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { usage } from "./args";
import {
	type ClerkCase,
	type ClerkInput,
	clerkCase,
	clerkMarkersOf,
	closedIn,
	hasPair,
	pairOf,
	pullsOf,
} from "./clerk-jobs";
import { EXIT, Fail, LEAD_ORIGIN_FROM, out, withDb } from "./db";
import { dismissalsSince, dismissible } from "./dismissal";
import { readConfig } from "./input-files";
import { holdsPrecedent, holdsRule } from "./law-sections";
import { leadOrigins, symbolOf } from "./leads";
import { issues, markers as markersTable } from "./schema";

const CASE_USAGE = "case <precinct> <issue>";

export type CaseMarker = {
	role: string;
	stage: string;
	fields: Record<string, string>;
	ord: string;
};
export type Need =
	"investigation" | "prosecutor" | "defender" | "court" | "clerk" | "none";

const RETURNING_ROLES = ["prosecutor", "defender"];
const BODY_RANK = 0;
const ORD_RANK_PART = 1;

const newest = (markers: CaseMarker[]) =>
	markers.reduce<CaseMarker | undefined>(
		(a, b) => (a === undefined || b.ord > a.ord ? b : a),
		undefined,
	);

const backToInvestigation = (m: CaseMarker) =>
	RETURNING_ROLES.includes(m.role) &&
	m.stage === "return" &&
	m.fields.to === "investigation";

const newestOf = (markers: CaseMarker[], role: string, stage?: string) =>
	newest(
		markers.filter(
			(m) => m.role === role && (stage === undefined || m.stage === stage),
		),
	);

type Funnel = { need: Exclude<Need, "clerk">; ruling?: CaseMarker };

function courtAfter(
	markers: CaseMarker[],
	after: CaseMarker,
	answered: boolean,
): Funnel {
	const r = newestOf(markers, "court");
	if (r === undefined || r.ord < after.ord) return { need: "court" };
	if (r.stage === "referral") return { need: answered ? "court" : "none" };
	const ruled = r.stage === "conviction" || r.stage === "acquittal";
	return { need: "none", ...(ruled ? { ruling: r } : {}) };
}

// a decline or a refute hands the case to the court, which alone writes the precedent
function funnelOf(markers: CaseMarker[], answered: boolean): Funnel {
	const c = newestOf(markers, "investigation", "case");
	if (c === undefined) return { need: "investigation" };
	const p = newestOf(markers, "prosecutor");
	if (p !== undefined && p.ord > c.ord && backToInvestigation(p))
		return { need: "investigation" };
	if (p === undefined || p.ord < c.ord) return { need: "prosecutor" };
	if (p.stage === "decline") return courtAfter(markers, p, answered);
	if (p.stage !== "charge") return { need: "none" };
	const d = newestOf(markers, "defender");
	if (d === undefined || d.ord < p.ord) return { need: "defender" };
	if (backToInvestigation(d)) return { need: "investigation" };
	if (d.stage !== "defence" && d.stage !== "refute") return { need: "none" };
	return courtAfter(markers, d, answered);
}

export type CaseView = { need: Need; clerk: ClerkCase };

// The cached comment whose last line is the counted marker with this ord, with its
// time and address. The rank of the ord is the comment's place among the comments by time.
export function rulingCommentOf(
	db: Database,
	precinct: string,
	issue: number,
	ord: string,
): { body: string; at: string; url: string | null } | undefined {
	const rank = Number(ord.split("|")[ORD_RANK_PART]);
	if (rank < 1) return undefined;
	const raw = drizzle(db)
		.select({ raw: markersTable.raw })
		.from(markersTable)
		.where(
			and(
				eq(markersTable.precinct, precinct),
				eq(markersTable.issue, issue),
				eq(markersTable.ord, ord),
			),
		)
		.get()?.raw;
	const comment = db
		.query(
			"SELECT body, at, url FROM comments WHERE precinct = ? AND kind = 'issue' AND number = ? ORDER BY at, rowid LIMIT 1 OFFSET ?",
		)
		.get(precinct, issue, rank - 1) as {
		body: string;
		at: string;
		url: string | null;
	} | null;
	return comment?.body.trimEnd().split("\n").at(-1)?.trim() === raw
		? (comment ?? undefined)
		: undefined;
}

type CloseRow = {
	state_reason: string | null;
	closed_at: string | null;
	lead_id: string | null;
};

// The input of the clerk's table and the facts that go with it: the need of the
// funnel and the counted ruling, the newest ruling the funnel accepts.
// since is the time of the key dismissals_since, null when there is none.
export function clerkInputOf(
	db: Database,
	precinct: string,
	issue: number,
	state: string,
	markers: CaseMarker[],
	answer: string | null,
	since: string | null,
	led = true,
) {
	const funnel = led
		? funnelOf(markers, answer !== null)
		: { need: "none" as const };
	const ruling = funnel.ruling;
	const rulingHolds = (test: (text: string) => boolean) => () => {
		const body = rulingCommentOf(db, precinct, issue, ruling?.ord ?? "")?.body;
		return body !== undefined && test(body);
	};
	const input: ClerkInput = {
		issue,
		state,
		markers,
		pulls: pullsOf(db, precinct),
		isClosed: closedIn(db, precinct),
		ruling,
		holdsPrecedent: rulingHolds(holdsPrecedent),
		dismissible: () => {
			const row = db
				.query(
					`SELECT i.state_reason, i.closed_at, m.lead_id ${LEAD_ORIGIN_FROM} AND i.precinct = ? AND i.issue = ?`,
				)
				.get(precinct, issue) as CloseRow | null;
			return dismissible(
				{
					reason: row?.state_reason ?? null,
					closedAt: row?.closed_at ?? null,
					leadId: row?.lead_id ?? null,
					since,
					base: pairOf(markers).base,
				},
				ruling,
				rulingHolds(holdsRule),
			);
		},
		others: () => clerkMarkersOf(db, precinct),
	};
	return { input, ruling, need: funnel.need };
}

// A pair marker means the case left the funnel. Only the clerk is left to act.
export function caseOf(
	db: Database,
	precinct: string,
	issue: number,
	state: string,
	markers: CaseMarker[],
	answer: string | null,
	since: string | null,
	led = true,
): CaseView {
	const { input, need } = clerkInputOf(
		db,
		precinct,
		issue,
		state,
		markers,
		answer,
		since,
		led,
	);
	const clerk = clerkCase(input);
	if (clerk.job !== "-") return { need: "clerk", clerk };
	const left = state === "CLOSED" || hasPair(markers);
	return { need: left ? "none" : need, clerk };
}

export function markersOf(db: Database, precinct: string, issue: number) {
	return drizzle(db)
		.select({
			role: markersTable.role,
			stage: markersTable.stage,
			fields: markersTable.fields,
			ord: markersTable.ord,
		})
		.from(markersTable)
		.where(
			and(eq(markersTable.precinct, precinct), eq(markersTable.issue, issue)),
		)
		.all()
		.map((m) => ({
			...m,
			fields: JSON.parse(m.fields) as Record<string, string>,
		}));
}

export const leadPlace = (ord: string) =>
	Number(ord.split("|")[ORD_RANK_PART]) === BODY_RANK ? "body" : "comment";

const NO_PLACE = "-::-";
const REQUIRED = "required";
const RESPONSE_UNIT = "response-unit";

function relatedOf(db: Database, precinct: string, issue: number, id: string) {
	if (id === "" || symbolOf(id) === NO_PLACE) return "-";
	const numbers = leadOrigins(db, precinct)
		.filter(
			(o) =>
				o.issue !== issue &&
				(o.lead_id ?? "") !== "" &&
				symbolOf(o.lead_id ?? "") === symbolOf(id),
		)
		.map((o) => o.issue);
	return numbers.join(",") || "-";
}

type Origin = {
	role: string;
	department: string | null;
	lead_id: string | null;
	ord: string;
};

function leadFields(
	db: Database,
	name: string,
	issue: number,
	markers: CaseMarker[],
) {
	const origin = db
		.query(
			`SELECT m.role, m.department, m.lead_id, m.ord ${LEAD_ORIGIN_FROM} AND i.precinct = ? AND i.issue = ?`,
		)
		.get(name, issue) as Origin | null;
	if (origin === null) return null;
	const sha = newestOf(markers, "investigation", "case")?.fields.sha;
	const returns = markers.filter(backToInvestigation);
	const returned = RETURNING_ROLES.filter((r) =>
		returns.some((m) => m.role === r),
	);
	return {
		round: returns.length + 1,
		returned: returned.join(",") || "-",
		department: origin.department ?? "-",
		sha: sha ?? "-",
		lead: leadPlace(origin.ord),
		related: relatedOf(db, name, issue, origin.lead_id ?? ""),
		kind:
			origin.role === RESPONSE_UNIT &&
			(origin.lead_id ?? "").endsWith(`::${REQUIRED}`)
				? "requirement"
				: "defect",
	};
}

const NO_LEAD = {
	round: "-",
	returned: "-",
	department: "-",
	sha: "-",
	lead: "-",
	related: "-",
	kind: "-",
};

type CaseStage = {
	need: Need;
	department: string;
	// the analysed commit of the newest case marker, `-` when there is none
	sha: string;
	state: string;
	pull: string;
	line: string;
};

// The stage of one cached issue. An issue missing from the cache fails with code 1.
// The lookup takes the argument as it came, and param() lets a string past the column's type:
// SQLite finds no issue for 0x5, where Number() would name issue 5.
export function caseStage(
	db: Database,
	name: string,
	asked: number | string,
): CaseStage {
	const issue = Number(asked);
	const row = drizzle(db)
		.select({
			state: issues.state,
			answer: issues.answer,
			answer_id: issues.answer_id,
		})
		.from(issues)
		.where(and(eq(issues.precinct, name), eq(issues.issue, param(asked))))
		.get();
	if (row === undefined)
		throw new Fail(
			EXIT.USAGE,
			`unknown issue ${name} #${asked} is missing from the cache`,
		);
	const markers = markersOf(db, name, issue);
	const lead = leadFields(db, name, issue, markers);
	const { need, clerk } = caseOf(
		db,
		name,
		issue,
		row.state,
		markers,
		row.answer,
		dismissalsSince(readConfig()),
		lead !== null,
	);
	const l = lead ?? NO_LEAD;
	return {
		need,
		department: String(l.department),
		sha: l.sha,
		state: row.state,
		pull: clerk.pull,
		line: `need=${need} round=${l.round} returned=${l.returned} department=${l.department} sha=${l.sha} state=${row.state} lead=${l.lead} related=${l.related} priority=${clerk.priority} job=${clerk.job} action=${clerk.action} pull=${clerk.pull} sources=${clerk.sources} branch=${clerk.branch} kind=${l.kind} answer=${row.answer ?? "-"} answer_id=${row.answer_id ?? "-"}`,
	};
}

export function caseCommand(args: string[]): void {
	if (args.length !== 2) throw usage(CASE_USAGE);
	const [name, issue] = args as [string, string];
	withDb((db) => out(caseStage(db, name, issue).line));
}

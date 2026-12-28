import type { Database } from "bun:sqlite";
import {
	and,
	count,
	eq,
	gt,
	gte,
	isNotNull,
	isNull,
	min,
	or,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { usage } from "./args";
import { awaitingDecision, clerkMarkersOf } from "./clerk-jobs";
import { type Lack, lackText } from "./constitution";
import { LEAD_ORIGIN_FROM, MINUTE_MS, out, withDb } from "./db";
import { readConfig } from "./input-files";
import { configValue } from "./law-sync";
import { type Subject, urlOf } from "./link";
import { byText } from "./markers";
import { isHanded, sourceMarkers } from "./pull-stage";
import { alarms, dispatches, precincts, pulls, roles } from "./schema";
import { progressChecks } from "./settings";

const ROLE_SILENT_INTERVALS = 3;
const TICK_FAILING_RUN = 3;
const NO_PROGRESS = "checks found a takeable order and the role took none";

type Candidate = {
	kind: string;
	ref: string;
	detail: string;
	url?: string | null;
};
type Synced = {
	synced_at: string | null;
	pulls_synced_at: string | null;
};

// A precinct is fresh in a tick when both of its syncs are not older than the tick's start.
export const isFresh = (p: Synced, started: string) =>
	(p.synced_at ?? "") >= started && (p.pulls_synced_at ?? "") >= started;

function ageMs(nowMs: number, since: string): number {
	return nowMs - Date.parse(since);
}

function noProgress(db: Database): Candidate[] {
	const n = progressChecks(configValue(readConfig() ?? "", "progress_checks"));
	const stuck = drizzle(db)
		.select({ name: roles.name })
		.from(roles)
		.where(gte(roles.checks, n))
		.orderBy(roles.name)
		.all();
	return stuck.map((r) => ({
		kind: "no-progress",
		ref: r.name,
		detail: NO_PROGRESS,
	}));
}

// a tick is dead when it has no end record and a later tick of its role exists
function tickHung(db: Database): Candidate[] {
	const dead = db
		.query(
			`SELECT t.id, t.role, t.started_at FROM ticks t
       WHERE t.ended_at IS NULL
         AND EXISTS (SELECT 1 FROM ticks l WHERE l.role = t.role AND l.id > t.id)
       ORDER BY t.id`,
		)
		.all() as { id: number; role: string; started_at: string }[];
	return dead.map((t) => ({
		kind: "tick-hung",
		ref: String(t.id),
		detail: `${t.role} started ${t.started_at}; when its run has stopped: remove its worktree, then end it with bin/journal tick end ${t.id} --outcome stopped-run-killed`,
	}));
}

function roleSilent(db: Database, nowMs: number): Candidate[] {
	const latest = db
		.query(
			`SELECT r.name, r.every_minutes, r.checked_at, max(t.started_at) AS last FROM roles r
       JOIN ticks t ON t.role = r.name
       WHERE EXISTS (SELECT 1 FROM ticks e WHERE e.role = r.name AND e.ended_at IS NOT NULL)
       GROUP BY r.name`,
		)
		.all() as {
		name: string;
		every_minutes: number;
		checked_at: string | null;
		last: string;
	}[];
	return latest
		.map((r) => {
			const since =
				r.checked_at && r.checked_at > r.last ? r.checked_at : r.last;
			return {
				...r,
				since,
				detail:
					since === r.last
						? `last tick started ${r.last}`
						: `last check ${since}`,
			};
		})
		.filter(
			(r) =>
				ageMs(nowMs, r.since) >
				ROLE_SILENT_INTERVALS * r.every_minutes * MINUTE_MS,
		)
		.map((r) => ({ kind: "role-silent", ref: r.name, detail: r.detail }));
}

function tickFailing(db: Database): Candidate[] {
	const failing = db
		.query(
			`WITH ranked AS (
         SELECT role, COALESCE(precinct, '-') AS precinct, outcome,
                ROW_NUMBER() OVER (PARTITION BY role, COALESCE(precinct, '-') ORDER BY ended_at DESC, id DESC) AS n
         FROM ticks WHERE ended_at IS NOT NULL AND (precinct IS NOT NULL OR role = 'duty-desk'))
       SELECT role, precinct FROM ranked WHERE n <= ${TICK_FAILING_RUN}
       GROUP BY role, precinct
       HAVING count(*) = ${TICK_FAILING_RUN}
          AND sum(outcome LIKE 'stopped-%' OR outcome LIKE 'skipped-%' OR outcome = 'failed') = ${TICK_FAILING_RUN}
       ORDER BY role, precinct`,
		)
		.all() as { role: string; precinct: string }[];
	return [
		...failing.map((f) => ({
			kind: "tick-failing",
			ref: `${f.role}/${f.precinct}`,
			detail: `last ${TICK_FAILING_RUN} ticks stopped, skipped or failed`,
		})),
		...unsyncedPrecincts(db),
	];
}

// the duty desk counts its ticks in a row that could not sync a precinct, and a stop before the sync counts none
function unsyncedPrecincts(db: Database): Candidate[] {
	const names = drizzle(db)
		.select({ name: precincts.name })
		.from(precincts)
		.where(
			and(
				gt(precincts.weight, 0),
				gte(precincts.sync_failures, TICK_FAILING_RUN),
			),
		)
		.orderBy(precincts.name)
		.all();
	return names.map((p) => ({
		kind: "tick-failing",
		ref: `duty-desk/${p.name}`,
		detail: `last ${TICK_FAILING_RUN} duty desk ticks did not sync it`,
	}));
}

// the duty desk records the cause at each read of a precinct
function noConstitution(db: Database): Candidate[] {
	const rows = drizzle(db)
		.select({ name: precincts.name, cause: precincts.constitution_cause })
		.from(precincts)
		.where(
			and(gt(precincts.weight, 0), isNotNull(precincts.constitution_cause)),
		)
		.orderBy(precincts.name)
		.all();
	return rows.map((r) => ({
		kind: "no-constitution",
		ref: r.name,
		detail: lackText(r.cause as Lack),
	}));
}

// How many texts the cache withholds on a precinct, and the first of them with their links.
const NAMED = 3;
const COMMENT_ID = /^[A-Za-z0-9_=-]+$/;
function withheldTexts(db: Database): Candidate[] {
	const names = drizzle(db)
		.select({ name: precincts.name })
		.from(precincts)
		.where(gt(precincts.weight, 0))
		.orderBy(precincts.name)
		.all();
	return names.flatMap(({ name }) => {
		const found = db
			.query(
				`SELECT 'issue' AS kind, issue AS number, NULL AS id FROM issues WHERE precinct = ?1 AND withheld = 1
         UNION ALL SELECT 'pull', number, NULL FROM pulls WHERE precinct = ?1 AND withheld = 1
         UNION ALL SELECT kind, number, id FROM comments WHERE precinct = ?1 AND withheld = 1
         ORDER BY 2, 1, 3`,
			)
			.all(name) as { kind: Subject; number: number; id: string | null }[];
		if (found.length === 0) return [];
		const named = found.slice(0, NAMED).map((t) => {
			const url = urlOf(db, name, t.kind, t.number);
			const what =
				t.id === null
					? `${t.kind} #${t.number}`
					: `comment ${COMMENT_ID.test(t.id) ? `${t.id} ` : ""}on ${t.kind} #${t.number}`;
			return url === null ? what : `${what} ${url}`;
		});
		const more =
			found.length > NAMED ? `, and ${found.length - NAMED} more` : "";
		return [
			{
				kind: "withheld-text",
				ref: name,
				detail: `${found.length} text${found.length === 1 ? " is" : "s are"} withheld, because the journal could not clean ${found.length === 1 ? "it" : "them"}: ${named.join("; ")}${more}. Edit or delete each on the host.`,
			},
		];
	});
}

// Marker lines by authors outside the trust, counted by the last issue sync.
function foreignMarkers(db: Database): Candidate[] {
	const rows = drizzle(db)
		.select({ name: precincts.name, n: precincts.foreign_markers })
		.from(precincts)
		.where(and(gt(precincts.weight, 0), gt(precincts.foreign_markers, 0)))
		.orderBy(precincts.name)
		.all();
	return rows.map((r) => ({
		kind: "foreign-markers",
		ref: r.name,
		detail: `${r.n} marker lines by authors outside acting_login and trusted_authors, which the journal ignores; only a former acting login of this installation belongs in trusted_authors`,
	}));
}

const WAITS_FOR_REVIEW = "pull request waits for a review of its finished work";
const WAITS_FOR_VOTE = "pull request waits for a vote on its newest spec";
const WAITS_FOR_PRECEDENT =
	"pull request waits for a decision on its precedent";

// Both waits skip a precinct of weight 0: it is never synced, so its cached pull requests go stale.
function decisionWaiting(db: Database): Candidate[] {
	const waiting = drizzle(db)
		.select({
			precinct: pulls.precinct,
			number: pulls.number,
			issues: pulls.issues,
			work: pulls.work,
		})
		.from(pulls)
		.innerJoin(precincts, eq(precincts.name, pulls.precinct))
		.where(
			and(
				or(eq(pulls.spec, "waiting"), eq(pulls.work, "ready")),
				gt(precincts.weight, 0),
			),
		)
		.orderBy(pulls.precinct, pulls.number)
		.all();
	const pairs = waiting
		.filter((p) => isHanded(sourceMarkers(db, p.precinct, p.issues), p.number))
		.map((p) => ({
			...p,
			detail: p.work === "ready" ? WAITS_FOR_REVIEW : WAITS_FOR_VOTE,
		}));
	// a pull request that both lists name has one alarm: the handed one wins
	const seen = new Set<string>();
	return [...pairs, ...precedentWaiting(db)]
		.filter((p) => {
			const ref = `${p.precinct}#${p.number}`;
			if (seen.has(ref)) return false;
			seen.add(ref);
			return true;
		})
		.sort((a, b) => byText(a.precinct, b.precinct) || a.number - b.number)
		.map((p) => ({
			kind: "decision-waiting",
			ref: `${p.precinct}#${p.number}`,
			detail: p.detail,
			// a vote on the newest spec links its comment, any other wait the pull request
			url:
				(p.detail === WAITS_FOR_VOTE
					? urlOf(db, p.precinct, "spec", p.number)
					: null) ?? urlOf(db, p.precinct, "pull", p.number),
		}));
}

type Waiting = { precinct: string; number: number; detail: string };

// a precedent pull request has no sources: the clerk's entry marker names it
function precedentWaiting(db: Database): Waiting[] {
	const open = drizzle(db)
		.select({ precinct: pulls.precinct, number: pulls.number })
		.from(pulls)
		.innerJoin(precincts, eq(precincts.name, pulls.precinct))
		.where(gt(precincts.weight, 0))
		.all();
	const waiting = new Map(
		[...new Set(open.map((p) => p.precinct))].map((precinct) => [
			precinct,
			new Set(
				[...clerkMarkersOf(db, precinct).values()].flatMap(awaitingDecision),
			),
		]),
	);
	return open
		.filter((p) => waiting.get(p.precinct)?.has(p.number))
		.map((p) => ({ ...p, detail: WAITS_FOR_PRECEDENT }));
}

// Deletes every alarm about the precinct, open or cleared, before its ticks go: `tick-hung` names
// only the tick. The ref of the two kinds left out is a role, whose name a precinct may share.
export function deleteAlarms(db: Database, precinct: string): void {
	db.query(
		`DELETE FROM alarms
     WHERE (kind = 'tick-hung' AND ref IN (SELECT CAST(id AS TEXT) FROM ticks WHERE precinct = ?1))
        OR (kind NOT IN ('no-progress', 'role-silent')
            AND (ref = ?1 OR ref LIKE ?1 || '#%' OR ref LIKE '%/' || ?1))`,
	).run(precinct);
}

type Detector = (db: Database, nowMs: number) => Candidate[];
// the alarms that read the journal's own records
const JOURNAL: Detector[] = [noProgress, tickHung, roleSilent, tickFailing];
// the alarms that read the host data in the cache, by kind, with refs that start with the precinct
const HOST: Record<string, Detector> = {
	"decision-waiting": decisionWaiting,
	"withheld-text": withheldTexts,
	"foreign-markers": foreignMarkers,
	"no-constitution": noConstitution,
};

// a changed detail is a new condition: the old alarm clears and the new one prints
const alarmKey = (a: Candidate) => `${a.kind} ${a.ref} ${a.detail}`;

// An alarm about an issue or a pull request ends with its link. The address is looked up
// when the alarm is judged, never stored in the alarm, so it is no part of the alarm's identity.
const alarmLine = (a: Candidate) =>
	`ALARM ${a.kind} ${a.ref} ${a.detail}${a.url ? ` ${a.url}` : ""}`;

// "journal" judges the alarms of the journal's own records. A set of precincts judges the host
// alarms of those precincts, whose cache was just refreshed, and clears the open host alarms of a
// precinct that gets none, a weight 0 or an unknown one. Everything else stays as it is.
export type Scope = "journal" | Set<string>;

export function reconcileAlarms(
	db: Database,
	stamp: string,
	repeat: boolean,
	scope: Scope,
): string[] {
	const orm = drizzle(db);
	const weighted = new Set(
		orm
			.select({ name: precincts.name })
			.from(precincts)
			.where(gt(precincts.weight, 0))
			.all()
			.map((r) => r.name),
	);
	const mine = ({ kind, ref }: Candidate) => {
		if (scope === "journal") return !(kind in HOST);
		const precinct = ref.split("#")[0] ?? "";
		return kind in HOST && (scope.has(precinct) || !weighted.has(precinct));
	};
	const nowMs = Date.parse(stamp);
	const wanted = (scope === "journal" ? JOURNAL : Object.values(HOST))
		.flatMap((detect) => detect(db, nowMs))
		.filter(mine);
	const open = orm
		.select()
		.from(alarms)
		.where(isNull(alarms.cleared_at))
		.orderBy(alarms.id)
		.all()
		.filter(mine);
	const wantedBy = new Map(wanted.map((w) => [alarmKey(w), w]));
	const openKeys = new Set(open.map(alarmKey));
	for (const o of open)
		if (!wantedBy.has(alarmKey(o)))
			orm
				.update(alarms)
				.set({ cleared_at: stamp })
				.where(eq(alarms.id, o.id))
				.run();
	const raised = wanted.filter((w) => !openKeys.has(alarmKey(w)));
	for (const w of raised)
		orm
			.insert(alarms)
			.values({
				kind: w.kind,
				ref: w.ref,
				detail: w.detail,
				raised_at: stamp,
				// the notified_at column is never read; it stays so the schema does not change
				notified_at: stamp,
			})
			.run();
	// the duty desk repeats an open alarm at each of its ticks, except one this call raised
	const repeated = repeat
		? open.flatMap((o) => wantedBy.get(alarmKey(o)) ?? [])
		: [];
	return [...raised, ...repeated].map(alarmLine);
}

function statusOrders(db: Database): string[] {
	const rows = drizzle(db)
		.select()
		.from(dispatches)
		.where(isNull(dispatches.outcome))
		.orderBy(dispatches.at, dispatches.id)
		.all();
	return rows.map(
		(r) =>
			`order ${r.id} ${r.precinct} ${r.role} ${r.department ?? "-"} ${r.issue ?? "-"} since ${r.at} ${r.taken_at ? `taken ${r.taken_at}` : "untaken"}`,
	);
}

function statusQueue(db: Database): string[] {
	const rows = drizzle(db)
		.select({
			role: dispatches.role,
			n: count(),
			oldest: min(dispatches.at),
		})
		.from(dispatches)
		.where(isNull(dispatches.outcome))
		.groupBy(dispatches.role)
		.orderBy(dispatches.role)
		.all();
	return rows.map((r) => `queue ${r.role} ${r.n} oldest ${r.oldest}`);
}

function statusTicks(db: Database): string[] {
	const rows = db
		.query(
			`SELECT role, started_at, ended_at, outcome FROM (
         SELECT role, started_at, ended_at, outcome,
                ROW_NUMBER() OVER (PARTITION BY role ORDER BY started_at DESC, id DESC) AS n
         FROM ticks)
       WHERE n = 1
       ORDER BY role`,
		)
		.all() as {
		role: string;
		started_at: string;
		ended_at: string | null;
		outcome: string | null;
	}[];
	return rows.map((r) =>
		r.ended_at === null
			? `last-tick ${r.role} running since ${r.started_at}`
			: `last-tick ${r.role} ${r.outcome} at ${r.ended_at}`,
	);
}

function statusAlarms(db: Database): string[] {
	const rows = drizzle(db)
		.select()
		.from(alarms)
		.where(isNull(alarms.cleared_at))
		.orderBy(alarms.id)
		.all();
	return rows.map(
		(r) => `alarm ${r.kind} ${r.ref} ${r.detail} since ${r.raised_at}`,
	);
}

function statusLeads(db: Database): string[] {
	const rows = db
		.query(
			`SELECT m.department, count(*) AS n ${LEAD_ORIGIN_FROM} AND i.state = 'OPEN'
       GROUP BY m.department ORDER BY m.department`,
		)
		.all() as { department: string | null; n: number }[];
	return rows.length === 0
		? ["leads 0"]
		: rows.map((r) => `leads ${r.department ?? "-"} ${r.n}`);
}

export function status(args: string[]): void {
	if (args.length > 0) throw usage("status");
	withDb((db) => {
		// the short summary comes first, the long list of open orders last
		const sections = [
			statusAlarms,
			statusQueue,
			statusTicks,
			statusLeads,
			statusOrders,
		];
		for (const section of sections) for (const line of section(db)) out(line);
	});
}

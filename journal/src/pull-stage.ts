import type { Database } from "bun:sqlite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { check, count, usage } from "./args";
import { type CaseMarker, markersOf } from "./cases";
import { DEFAULT_PRIORITY, pairOf, priorityOf } from "./clerk-jobs";
import { out, withDb } from "./db";
import type { Vote, Work } from "./pulls";
import { precincts, pulls } from "./schema";

const PULL_USAGE = "pull <precinct> <pull request>";
const OPEN_VOTES = ["none", "down"];
const NONE = "-";

export type PullStage = {
	need: "spec-writer" | "executor" | "none";
	spec: string;
	specId: string;
	work: string;
	sources: string;
	priority: string;
};

const MISSING: PullStage = {
	need: "none",
	spec: NONE,
	specId: NONE,
	work: NONE,
	sources: NONE,
	priority: DEFAULT_PRIORITY,
};

// the weight is null when the pull request has no precinct
type Cached = { spec: Vote; work: Work; weight: number | null };

const EXECUTABLE_WORK = ["todo", "returned"];

function needOf(row: Cached, handed: boolean): PullStage["need"] {
	if ((row.weight ?? 0) <= 0 || !handed) return "none";
	if (OPEN_VOTES.includes(row.spec)) return "spec-writer";
	if (row.spec === "up" && EXECUTABLE_WORK.includes(row.work))
		return "executor";
	return "none";
}

export function sourceMarkers(
	db: Database,
	precinct: string,
	issues: string,
): CaseMarker[][] {
	return issues
		.split(",")
		.filter(Boolean)
		.map((issue) => markersOf(db, precinct, Number(issue)));
}

export function isHanded(marked: CaseMarker[][], number: number): boolean {
	return marked.some((markers) => {
		const pair = pairOf(markers);
		return pair.base === "handed" && pair.pull === String(number);
	});
}

// The next role's need for one cached pull request, without the open-order check.
export function stageOf(
	db: Database,
	precinct: string,
	number: number,
): PullStage {
	const row = drizzle(db)
		.select({
			issues: pulls.issues,
			spec: pulls.spec,
			work: pulls.work,
			spec_id: pulls.spec_id,
			weight: precincts.weight,
		})
		.from(pulls)
		.leftJoin(precincts, eq(precincts.name, pulls.precinct))
		.where(and(eq(pulls.precinct, precinct), eq(pulls.number, number)))
		.get();
	if (row === undefined) return MISSING;
	const marked = sourceMarkers(db, precinct, row.issues);
	return {
		need: needOf(row, isHanded(marked, number)),
		spec: row.spec,
		specId: row.spec_id,
		work: row.work,
		sources: row.issues || NONE,
		priority: marked.map(priorityOf).sort()[0] ?? DEFAULT_PRIORITY,
	};
}

export const pullLine = (s: PullStage) =>
	`need=${s.need} spec=${s.spec} spec_id=${s.specId} work=${s.work} sources=${s.sources} priority=${s.priority}`;

export function pullCommand(args: string[]): void {
	if (args.length !== 2) throw usage(PULL_USAGE);
	const [name, number] = args as [string, string];
	check("precinct", name);
	const m = count(number, "pull request", 1);
	withDb((db) => out(pullLine(stageOf(db, name, m))));
}

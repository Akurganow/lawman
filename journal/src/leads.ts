import type { Database } from "bun:sqlite";
import { and, eq, isNotNull, max } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { check, parseArgs } from "./args";
import { EXIT, Fail, LEAD_ORIGIN_FROM, out, withDb } from "./db";
import { canonicalId } from "./markers";
import { dispatches } from "./schema";

export const CAP_TABLE: { upTo: number | null; cap: number }[] = [
	{ upTo: 2, cap: 3 },
	{ upTo: 4, cap: 1 },
	{ upTo: null, cap: 0 },
];

const LEADS_USAGE = "leads <precinct> [--department <d>]";
const SEEN_USAGE = "seen <precinct> --id <path::symbol::kind>";
const CAP_USAGE = "cap <precinct> --department <d>";
const LAST_USAGE = "last <precinct> --role <role>";
const COMPLETED = "COMPLETED";

type Origin = {
	issue: number;
	state: string;
	state_reason: string | null;
	department: string | null;
	lead_id: string | null;
	title: string;
};

export function leadOrigins(db: Database, name: string): Origin[] {
	return db
		.query(
			`SELECT i.issue, i.state, i.state_reason, m.department, m.lead_id, i.title ${LEAD_ORIGIN_FROM} AND i.precinct = ?
       ORDER BY i.issue`,
		)
		.all(name) as Origin[];
}

export function leads(args: string[]): void {
	const { pos, opt } = parseArgs(args, 1, [], LEADS_USAGE, ["department"]);
	const name = check("precinct", pos[0]);
	const department =
		opt.department === undefined ? null : check("department", opt.department);
	withDb((db) => {
		for (const o of leadOrigins(db, name)) {
			if (
				o.state !== "OPEN" ||
				(department !== null && o.department !== department)
			)
				continue;
			out(
				o.issue,
				o.state,
				o.state_reason ?? "",
				o.department ?? "",
				o.lead_id ?? "",
				o.title,
			);
		}
	});
}

export const symbolOf = (id: string) => id.slice(0, id.lastIndexOf("::"));

export function seenLine(origins: Origin[], id: string): string {
	const same = origins.filter((o) => o.lead_id === id);
	const open = same.find((o) => o.state === "OPEN");
	if (open) return `open #${open.issue}`;
	const fixed = same.find(
		(o) => o.state === "CLOSED" && o.state_reason === COMPLETED,
	);
	return fixed ? `fixed #${fixed.issue}` : "none";
}

export function seen(args: string[]): void {
	const { pos, opt } = parseArgs(args, 1, ["id"], SEEN_USAGE);
	const name = check("precinct", pos[0]);
	if (!canonicalId(opt.id))
		throw new Fail(EXIT.USAGE, `invalid id: ${JSON.stringify(opt.id)}`);
	withDb((db) => out(seenLine(leadOrigins(db, name), opt.id)));
}

function capFor(open: number): number {
	const row = CAP_TABLE.find((r) => r.upTo === null || open <= r.upTo);
	if (row === undefined) throw new Error("CAP_TABLE has no open-ended row");
	return row.cap;
}

export function capOf(
	db: Database,
	name: string,
	department: string,
): { cap: number; open: number } {
	const origins = leadOrigins(db, name).filter(
		(o) => o.state === "OPEN" && o.department === department,
	);
	const open = origins.length;
	return { cap: capFor(open), open };
}

export function cap(args: string[]): void {
	const { pos, opt } = parseArgs(args, 1, ["department"], CAP_USAGE);
	const name = check("precinct", pos[0]);
	const department = check("department", opt.department);
	withDb((db) => {
		const { cap, open } = capOf(db, name, department);
		out(`cap=${cap} open=${open}`);
	});
}

export type Visit = { department: string; at: string };

export function lastVisits(
	db: Database,
	name: string,
	roleName: string,
): Visit[] {
	return drizzle(db)
		.select({ department: dispatches.department, at: max(dispatches.at) })
		.from(dispatches)
		.where(
			and(
				eq(dispatches.precinct, name),
				eq(dispatches.role, roleName),
				isNotNull(dispatches.department),
			),
		)
		.groupBy(dispatches.department)
		.orderBy(max(dispatches.at), dispatches.department)
		.all() as Visit[];
}

export function last(args: string[]): void {
	const { pos, opt } = parseArgs(args, 1, ["role"], LAST_USAGE);
	const name = check("precinct", pos[0]);
	const roleName = check("role", opt.role);
	withDb((db) => {
		for (const r of lastVisits(db, name, roleName)) out(r.department, r.at);
	});
}

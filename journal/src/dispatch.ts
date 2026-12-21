import type { Database } from "bun:sqlite";
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { check, count, parseArgs, subcommand, usage } from "./args";
import {
	EXIT,
	Fail,
	inTransaction,
	isConstraint,
	now,
	out,
	readStdin,
	requirePrecinct,
	withDb,
} from "./db";
import { orderPriority, PULL_ROLES } from "./due";
import { commandFolder, isSyncFolder } from "./launch";
import { creditVisit } from "./precincts";
import { dispatches, roles, ticks } from "./schema";

const DISPATCH_USAGE =
	"dispatch add --precinct <p> --role <r> [--department <d>] [--issue <n>]";
export const PATROL = "patrol";
export const OVERSIGHT = "oversight";

function dispatchAdd(db: Database, args: string[]): void {
	const { opt } = parseArgs(args, 0, ["precinct", "role"], DISPATCH_USAGE, [
		"department",
		"issue",
	]);
	const precinctName = check("precinct", opt.precinct);
	const roleName = check("role", opt.role);
	const department =
		opt.department === undefined ? null : check("department", opt.department);
	const issue = opt.issue === undefined ? null : count(opt.issue, "issue", 1);
	requirePrecinct(db, precinctName);
	try {
		const order = drizzle(db)
			.insert(dispatches)
			.values({
				at: now(),
				precinct: precinctName,
				role: roleName,
				department,
				issue,
			})
			.returning({ id: dispatches.id })
			.get();
		out(order.id);
	} catch (e) {
		if (!isConstraint(e)) throw e;
		throw new Fail(
			EXIT.DUPLICATE_ORDER,
			`open order already exists for this precinct, role and issue: ${precinctName} ${roleName} ${issue ?? ""}`.trimEnd(),
		);
	}
}

export type Taken = {
	id: number;
	precinct: string;
	repo: string;
	department: string | null;
	issue: number | null;
};

// An order's own outcome is a token of the role's own section of the law:
// none of the shared forms, and not open.
const OWN_OUTCOME = `outcome NOT IN ('silent', 'returned', 'failed')
  AND outcome NOT GLOB 'skipped-*' AND outcome NOT GLOB 'stopped-*'`;
const PULL_LIST = PULL_ROLES.map((r) => `'${r}'`).join(", ");

// An order nobody took comes before an order a tick took. Inside each group
// patrol takes by weight: the precinct that the credit picks comes first, and
// its unique name ends every tie. The other roles take by priority, P0 first,
// then the oldest order. A tie goes to the precinct with fewer orders of the
// role that ended with an own outcome, then to the issue or pull request whose
// last earlier order is the oldest, one with none first, then, for the issue
// roles, to the oldest issue, then to precinct and number.
// A precinct of weight 0 has no takeable patrol or oversight order.
export function takeableOrders(db: Database, roleName: string): Taken[] {
	// `earlier` reads the closed orders: the open-order index leaves every other
	// order of the role on the same precinct and issue closed and older
	const rows = db
		.query(
			`WITH own AS (
           SELECT precinct, count(*) AS n FROM dispatches
           WHERE role = ?1 AND ${OWN_OUTCOME} GROUP BY precinct),
         earlier AS (
           SELECT precinct, issue, max(at) AS at FROM dispatches
           WHERE role = ?1 AND outcome IS NOT NULL GROUP BY precinct, issue)
         SELECT d.id, d.precinct, p.repo, d.department, d.issue,
           d.taken_at IS NOT NULL AS taken
         FROM dispatches d
         JOIN precincts p ON p.name = d.precinct
         LEFT JOIN own w ON w.precinct = d.precinct
         LEFT JOIN earlier e ON e.precinct = d.precinct AND e.issue IS d.issue
         LEFT JOIN issues i ON ?1 NOT IN (${PULL_LIST})
           AND i.precinct = d.precinct AND i.issue = d.issue
         WHERE d.role = ?1 AND d.outcome IS NULL
           AND (?1 NOT IN ('${PATROL}', '${OVERSIGHT}') OR p.weight > 0)
         ORDER BY taken,
           CASE WHEN ?1 = '${PATROL}' THEN -(p.credit + p.weight) END,
           CASE WHEN ?1 = '${PATROL}' THEN p.name END, d.at,
           coalesce(w.n, 0), e.at IS NOT NULL, e.at, i.created_at,
           d.precinct, d.issue, d.id`,
		)
		.all(roleName) as (Taken & { taken: number })[];
	// The priority comes between the taken group and the age of the order. It is
	// read here, at the take, so a later ruling moves a written order. A role
	// without a priority reads the default for every order, and the stable sort
	// keeps the order above inside a priority.
	return rows
		.map((o) => ({
			o,
			priority: orderPriority(db, roleName, o.precinct, o.issue ?? 0),
		}))
		.sort(
			(a, b) => a.o.taken - b.o.taken || a.priority.localeCompare(b.priority),
		)
		.map(({ o }) => o);
}

// Inside the caller's transaction. A patrol take moves the credit: every
// admitted precinct gains its weight, the taken one loses the sum.
export function takeOrder(
	db: Database,
	roleName: string,
	id: number,
	stamp: string,
): boolean {
	const orders = takeableOrders(db, roleName);
	const order = orders.find((o) => o.id === id);
	if (order === undefined) return false;
	const orm = drizzle(db);
	orm
		.update(dispatches)
		.set({ taken_at: stamp })
		.where(eq(dispatches.id, id))
		.run();
	orm.update(roles).set({ checks: 0 }).where(eq(roles.name, roleName)).run();
	if (roleName === PATROL)
		creditVisit(
			db,
			[...new Set(orders.map((o) => o.precinct))],
			order.precinct,
		);
	return true;
}

export function dispatch(args: string[]): void {
	const [name, ...rest] = args;
	if (name !== "add") throw usage(DISPATCH_USAGE);
	withDb((db) => dispatchAdd(db, rest));
}

const TICK_USAGE =
	"tick <start --role <r> [--order <id>]|continue <id>|input (<id> [--part <k>]|--role <r> --part <k>)|end <id> --outcome <token> [--precinct <p>] [--department <d>] [--dispatch <id>]|list (--limit <n>|--id <n>) [--role <r>] [--precinct <p>]>";

const isRealDir = (path: string) => {
	try {
		return lstatSync(path).isDirectory();
	} catch {
		return false;
	}
};

// Removes the folders of runs/ whose names pass the test. A link is never
// followed: only a real folder is a target.
function removeRuns(remove: (name: string) => boolean): void {
	const runs = join(commandFolder(), "runs");
	if (!isRealDir(runs)) return;
	let names: string[];
	try {
		names = readdirSync(runs);
	} catch {
		return;
	}
	for (const name of names.filter(remove)) {
		const folder = join(runs, name);
		try {
			if (isRealDir(folder)) rmSync(folder, { recursive: true, force: true });
		} catch {
			// a folder that stays is no reason to fail the command; the next sweep tries again
		}
	}
}

// The duty desk start removes the folders of ended ticks and its own sync
// folders. The sync folders of other roles stay: their sync runs before their
// tick opens, so nothing here tells a finished one from a running one.
export function sweepRuns(db: Database, role: string): void {
	const orm = drizzle(db);
	const hasEnded = (id: number) =>
		orm
			.select({ id: ticks.id })
			.from(ticks)
			.where(and(eq(ticks.id, id), isNotNull(ticks.ended_at)))
			.get() !== undefined;
	removeRuns(
		(name) =>
			isSyncFolder(name, role) ||
			(/^[1-9][0-9]*$/.test(name) && hasEnded(Number(name))),
	);
}

function tickEnd(db: Database, args: string[]): void {
	const { pos, opt } = parseArgs(args, 1, ["outcome"], TICK_USAGE, [
		"precinct",
		"department",
		"dispatch",
	]);
	const id = count(pos[0], "id", 1);
	const outcome = check("outcome", opt.outcome);
	const precinct =
		opt.precinct === undefined ? undefined : check("precinct", opt.precinct);
	const department =
		opt.department === undefined
			? undefined
			: check("department", opt.department);
	const order =
		opt.dispatch === undefined ? null : count(opt.dispatch, "dispatch", 1);
	const report = readStdin();
	const orm = drizzle(db);
	const role = inTransaction(db, () => {
		const ended = orm
			.update(ticks)
			.set({
				ended_at: now(),
				outcome,
				report,
				parts: null,
				// an undefined value leaves its column as it is
				precinct,
				department,
			})
			.where(and(eq(ticks.id, id), isNull(ticks.ended_at)))
			.returning({ role: ticks.role })
			.get();
		if (!ended) throw new Fail(EXIT.USAGE, `no open tick with id ${id}`);
		if (order !== null) {
			const closed = orm
				.update(dispatches)
				.set({ outcome, closed_at: now() })
				.where(and(eq(dispatches.id, order), isNull(dispatches.outcome)))
				.returning({ id: dispatches.id })
				.get();
			if (!closed) throw new Fail(EXIT.USAGE, `no open order with id ${order}`);
		}
		return ended.role;
	});
	removeRuns((name) => name === String(id) || isSyncFolder(name, role));
}

function tickList(db: Database, args: string[]): void {
	const { opt } = parseArgs(args, 0, [], TICK_USAGE, [
		"limit",
		"id",
		"role",
		"precinct",
	]);
	if ((opt.limit === undefined) === (opt.id === undefined))
		throw usage(TICK_USAGE);
	const id = opt.id === undefined ? undefined : count(opt.id, "id", 1);
	const limit = opt.limit === undefined ? 1 : count(opt.limit, "limit", 1);
	const role = opt.role === undefined ? undefined : check("role", opt.role);
	const precinct =
		opt.precinct === undefined ? undefined : check("precinct", opt.precinct);
	const rows = drizzle(db)
		.select({
			id: ticks.id,
			role: ticks.role,
			precinct: ticks.precinct,
			department: ticks.department,
			outcome: ticks.outcome,
			started_at: ticks.started_at,
			ended_at: ticks.ended_at,
			report: ticks.report,
		})
		.from(ticks)
		.where(
			and(
				id === undefined ? undefined : eq(ticks.id, id),
				role === undefined ? undefined : eq(ticks.role, role),
				precinct === undefined ? undefined : eq(ticks.precinct, precinct),
			),
		)
		.orderBy(desc(ticks.started_at), desc(ticks.id))
		.limit(limit)
		.all();
	for (const t of rows) {
		out(
			t.id,
			t.role,
			t.precinct ?? "-",
			t.department ?? "-",
			t.outcome ?? "running",
			t.started_at,
			t.ended_at ?? "-",
		);
		for (const line of (t.report ?? "").split("\n"))
			if (line !== "") out(`| ${line}`);
	}
}

const TICK_COMMANDS: Record<string, (db: Database, args: string[]) => void> = {
	end: tickEnd,
	list: tickList,
};

// the starts and the input load the parser and the cleaning inside the command
export function tick(args: string[]): undefined | Promise<number> {
	const [name, ...rest] = args;
	if (name === "start" && !rest.includes("--order"))
		return import("./duty-desk").then((m) => m.dutyDeskStart(rest));
	if (name === "start")
		return import("./tick-start").then((m) => m.tickStart(rest));
	if (name === "continue")
		return import("./duty-desk").then((m) => m.dutyDeskContinue(rest));
	if (name === "input")
		return import("./tick-start").then((m) => m.tickInput(rest));
	const { run, rest: tail } = subcommand(TICK_COMMANDS, args, TICK_USAGE);
	withDb((db) => run(db, tail));
	return undefined;
}

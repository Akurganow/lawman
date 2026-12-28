import type { Database } from "bun:sqlite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { deleteAlarms } from "./alarms";
import { check, count, parseArgs, subcommand, usage } from "./args";
import {
	EXIT,
	Fail,
	inTransaction,
	isConstraint,
	out,
	requirePrecinct,
	withDb,
} from "./db";
import { removeRuns } from "./launch";
import {
	closedSpecs,
	comments,
	dispatches,
	issues,
	kept,
	markers,
	precincts,
	pulls,
	roles,
	ticks,
} from "./schema";

const PRECINCT_USAGE =
	"precinct <add <name> --repo <owner/repo> --weight <n>|set <name> [--weight <n>] [--repo <owner/repo>]|remove <name>|list>";

function precinctAdd(db: Database, args: string[]): void {
	const { pos, opt } = parseArgs(args, 1, ["repo", "weight"], PRECINCT_USAGE);
	const name = check("precinct", pos[0]);
	const repo = check("repo", opt.repo);
	const weight = count(opt.weight, "weight", 0);
	try {
		drizzle(db).insert(precincts).values({ name, repo, weight }).run();
	} catch (e) {
		if (!isConstraint(e)) throw e;
		throw new Fail(
			EXIT.USAGE,
			`precinct or repo already registered: ${name} ${repo}`,
		);
	}
}

// the name stays: it keys the records of the precinct, so only the weight and the address change
function precinctSet(db: Database, args: string[]): void {
	const { pos, opt } = parseArgs(args, 1, [], PRECINCT_USAGE, [
		"weight",
		"repo",
	]);
	const name = check("precinct", pos[0]);
	if (opt.weight === undefined && opt.repo === undefined)
		throw usage(PRECINCT_USAGE);
	const weight =
		opt.weight === undefined ? undefined : count(opt.weight, "weight", 0);
	const repo = opt.repo === undefined ? undefined : check("repo", opt.repo);
	const orm = drizzle(db);
	inTransaction(db, () => {
		requirePrecinct(db, name);
		if (repo !== undefined) {
			try {
				orm
					.update(precincts)
					.set({ repo })
					.where(eq(precincts.name, name))
					.run();
			} catch (e) {
				if (!isConstraint(e)) throw e;
				throw new Fail(EXIT.USAGE, `repo already registered: ${repo}`);
			}
		}
		if (weight !== undefined) {
			orm
				.update(precincts)
				.set({ weight })
				.where(eq(precincts.name, name))
				.run();
			orm.update(precincts).set({ credit: 0 }).run();
		}
	});
}

// Ticks stand apart, because their run folders go with them.
const RECORDS = [
	dispatches,
	issues,
	markers,
	pulls,
	comments,
	kept,
	closedSpecs,
] as const;

function precinctRemove(db: Database, args: string[]): void {
	const { pos } = parseArgs(args, 1, [], PRECINCT_USAGE);
	const name = check("precinct", pos[0]);
	const orm = drizzle(db);
	const removed = inTransaction(db, () => {
		requirePrecinct(db, name);
		deleteAlarms(db, name);
		for (const table of RECORDS)
			orm.delete(table).where(eq(table.precinct, name)).run();
		const gone = orm
			.delete(ticks)
			.where(eq(ticks.precinct, name))
			.returning({ id: ticks.id })
			.all();
		orm.delete(precincts).where(eq(precincts.name, name)).run();
		return new Set(gone.map((t) => String(t.id)));
	});
	// a later tick may get the id of a removed one and must not find its folder
	removeRuns((folder) => removed.has(folder));
}

function precinctList(db: Database, args: string[]): void {
	if (args.length > 0) throw usage(PRECINCT_USAGE);
	const rows = drizzle(db)
		.select()
		.from(precincts)
		.orderBy(precincts.name)
		.all();
	for (const r of rows) {
		out(r.name, r.repo, r.weight, r.credit, r.synced_at ?? "");
	}
}

const PRECINCT_COMMANDS: Record<
	string,
	(db: Database, args: string[]) => void
> = {
	add: precinctAdd,
	set: precinctSet,
	remove: precinctRemove,
	list: precinctList,
};

export function precinct(args: string[]): void {
	const { run, rest } = subcommand(PRECINCT_COMMANDS, args, PRECINCT_USAGE);
	withDb((db) => run(db, rest));
}

export function role(args: string[]): void {
	const text = "role <set <role> --every <minutes>|unset <role>>";
	if (args[0] === "unset") {
		const { pos } = parseArgs(args.slice(1), 1, [], text);
		const name = check("role", pos[0]);
		withDb((db) => {
			drizzle(db).delete(roles).where(eq(roles.name, name)).run();
		});
		return;
	}
	if (args[0] !== "set") throw usage(text);
	const { pos, opt } = parseArgs(args.slice(1), 1, ["every"], text);
	const name = check("role", pos[0]);
	const minutes = count(opt.every, "minutes", 1);
	withDb((db) => {
		drizzle(db)
			.insert(roles)
			.values({ name, every_minutes: minutes })
			.onConflictDoUpdate({
				target: roles.name,
				set: { every_minutes: minutes },
			})
			.run();
	});
}

// every admitted precinct gains its weight, the chosen one loses their sum
export function creditVisit(
	db: Database,
	admitted: string[],
	chosen: string,
): void {
	const orm = drizzle(db);
	const bump = (name: string) =>
		orm
			.update(precincts)
			.set({ credit: sql`${precincts.credit} + ${precincts.weight}` })
			.where(eq(precincts.name, name))
			.returning({ weight: precincts.weight })
			.get();
	const total = admitted.reduce(
		(sum, name) => sum + (bump(name)?.weight ?? 0),
		0,
	);
	orm
		.update(precincts)
		.set({ credit: sql`${precincts.credit} - ${total}` })
		.where(eq(precincts.name, chosen))
		.run();
}

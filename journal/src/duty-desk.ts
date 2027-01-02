import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { isFresh, reconcileAlarms } from "./alarms";
import { check, count, fits, parseArgs, usage } from "./args";
import { consents, licensesAllowed } from "./consent";
import { type Lack, lackingPrecincts, lackOf, SLUG } from "./constitution";
import { EXIT, Fail, inTransaction, now, out, withDb } from "./db";
import {
	departmentNames,
	departmentPage,
	listSharedPages,
	type PageRead,
} from "./department-page";
import {
	OVERSIGHT,
	PATROL,
	sweepRuns,
	type Taken,
	takeableOrders,
} from "./dispatch";
import { dueEntries } from "./due";
import { languageLine, orderLine, readConfig } from "./input-files";
import { framed } from "./input-parts";
import { DUTY_DESK, ROLES } from "./input-roles";
import { intakeWaiting } from "./intake";
import { lacksDocument, listed } from "./judging-document";
import { commandFolder, hasCommand, precinctPlace } from "./launch";
import { configValue } from "./law-sync";
import { lawCheck, lawVersion } from "./law-version";
import { lintPage } from "./lint";
import { asciiLower } from "./markers";
import { empty, type Operated, operate } from "./operations";
import { entryKind, treeFile, treeFiles } from "./precedent";
import { rotationOrder } from "./rotation";
import { dispatches, precincts, ticks } from "./schema";
import { JOBS } from "./settings";
import { openTickOf, stageFor } from "./tick-start";

const START_USAGE =
	"tick start --role <r> --order <id>|tick start --role duty-desk";
const CONTINUE_USAGE = "tick continue <id>";
const CONSTITUTION = "LAWMAN.md";
const RESPONSE_UNIT = "response-unit";
// the commands that read the constitution and the pages; a precinct without one is read from a tree
const READING_COMMANDS = ["fetch", "files", "file"] as const;
// the roles whose orders come from the cases and the pull requests
const CASE_ROLES = [
	"investigation",
	"prosecutor",
	"defender",
	"court",
	"clerk",
	"spec-writer",
	"executor",
];

type Tick = { id: number; started: string };
type Reading = {
	files: string;
	// the constitution's Departments lines: name and judging path, or `none`
	departments: [string, string][];
	// one page of the precinct at the revision or in the tree; a failed read says why
	page: (parts: string[]) => Promise<PageRead>;
};
// What one read of a precinct found. `cause` is the recorded lack of an unusable constitution.
// A read that failed before the constitution has neither a reading nor a cause.
type Read = { reading: Reading | null; cause: Lack | null };
type Visit = Read & { department: string | null };
type Written = Taken & { role: string };

const call = (args: string[], author = "") => ({ args, author, reset: false });
const firstLine = (r: Operated) =>
	r.blocks[0] !== undefined && "line" in r.blocks[0] ? r.blocks[0].line : "";

const weighted = (db: Database) =>
	drizzle(db)
		.select()
		.from(precincts)
		.where(gt(precincts.weight, 0))
		.orderBy(precincts.name)
		.all();

function print(t: Tick, alarms: string[], lines: string[]): number {
	out(
		framed(
			[[...alarms, languageLine(readConfig()), ...lines]],
			() => `role=${DUTY_DESK} tick=${t.id}`,
		)[0] ?? "",
	);
	return EXIT.OK;
}

function ended(
	t: Tick,
	alarms: string[],
	outcome: string,
	report: string,
): number {
	withDb((db) =>
		drizzle(db)
			.update(ticks)
			.set({ ended_at: now(), outcome, report })
			.where(and(eq(ticks.id, t.id), isNull(ticks.ended_at)))
			.run(),
	);
	return print(t, alarms, [`ended ${outcome}`, `report ${report}`]);
}

// The shared department pages of the law. A failed listing leaves none and says so.
function sharedPages(blockers: string[]): string[] {
	try {
		return listSharedPages();
	} catch {
		blockers.push("shared department pages: the listing failed");
		return [];
	}
}

const missingCommand = (p: string) =>
	READING_COMMANDS.some((op) => !hasCommand(precinctPlace(p), op));

const treeFolder = (t: Tick, p: string) => `runs/${t.id}/tree-${p}`;
const treeAt = (t: Tick, p: string) => join(commandFolder(), treeFolder(t, p));
// a tree that cannot be looked at counts as absent, which Blockers then name
const isFolder = (path: string) => {
	try {
		return entryKind(path) === "dir";
	} catch {
		return false;
	}
};

// A precinct whose constitution is unusable: the cause goes to Blockers and is recorded.
const lackedBy =
	(p: string, blockers: string[]) =>
	(cause: Lack): Read => {
		blockers.push(`${p}: ${SLUG[cause]}`);
		return { reading: null, cause };
	};

// The constitution of a precinct without a command, from the tree that its self fetch made.
function readTree(p: string, t: Tick, blockers: string[]): Read {
	const unread: Read = { reading: null, cause: null };
	const tree = treeAt(t, p);
	if (!isFolder(tree)) {
		blockers.push(`${p}: no tree at ${treeFolder(t, p)} for the self fetch`);
		return unread;
	}
	let files: string;
	let file: PageRead;
	try {
		files = treeFiles(tree).sort().join("\n");
		if (!listed(files, CONSTITUTION)) return lackedBy(p, blockers)("missing");
		file = treeFile(tree, [CONSTITUTION]);
	} catch (e) {
		blockers.push(`${p}: tree ${(e as Error).message}`);
		return unread;
	}
	if (file.kind !== "page") {
		blockers.push(`${p}: constitution is not a plain file in the tree`);
		return unread;
	}
	const lint = lintPage("constitution", file.text);
	if (lint.reasons.length > 0)
		return lackedBy(p, blockers)(lackOf(lint.reasons));
	const page = async (parts: string[]): Promise<PageRead> => {
		let read: PageRead;
		try {
			read = treeFile(tree, parts);
		} catch (e) {
			return { kind: "failed", why: (e as Error).message };
		}
		return read.kind === "failed"
			? { ...read, why: "is not a plain file in the tree" }
			: read;
	};
	return {
		reading: { files, departments: lint.departments, page },
		cause: null,
	};
}

// The fetch and the constitution of one precinct by its commands. The line of the failed
// command when one fails, which the role then does itself.
async function readByCommands(
	p: string,
	blockers: string[],
): Promise<Read | string> {
	const lacking = lackedBy(p, blockers);
	const fetched = await operate(p, "fetch", call([]));
	if (fetched.text === null) return firstLine(fetched);
	const revision = fetched.text.replace(/\r?\n$/, "");
	const files = await operate(p, "files", call([revision]));
	if (files.text === null) return firstLine(files);
	if (!listed(files.text, CONSTITUTION)) return lacking("missing");
	const file = await operate(p, "file", call([revision, CONSTITUTION]));
	if (file.text === null) return `constitution ${firstLine(file)}`;
	const lint = lintPage("constitution", file.text);
	if (lint.reasons.length > 0) return lacking(lackOf(lint.reasons));
	const page = async (parts: string[]): Promise<PageRead> => {
		const read = await operate(p, "file", call([revision, parts.join("/")]));
		return read.text === null
			? { kind: "failed", why: firstLine(read) }
			: { kind: "page", text: read.text };
	};
	return {
		reading: { files: files.text, departments: lint.departments, page },
		cause: null,
	};
}

// The fetch and the constitution of one precinct. No reading, with the cause in Blockers, when either fails.
// A tree that stands, from the self fetch of the role, is read in place of the commands.
// Without a tree, a missing or failed command goes to Blockers.
async function readPrecinct(
	p: string,
	t: Tick,
	blockers: string[],
): Promise<Read> {
	if (isFolder(treeAt(t, p)) || missingCommand(p))
		return readTree(p, t, blockers);
	const read = await readByCommands(p, blockers);
	if (typeof read !== "string") return read;
	blockers.push(`${p}: ${read}`);
	return { reading: null, cause: null };
}

// the precinct place: the page of the department when the reading lists it
const hostRead = (reading: Reading, d: string) => async (): Promise<PageRead> =>
	listed(reading.files, `.lawman/departments/${d}.md`)
		? reading.page([".lawman", "departments", `${d}.md`])
		: { kind: "none" };

// The department that has waited longest and can take a lead, as the rotation walks it.
async function chooseDepartment(
	p: string,
	reading: Reading,
	shared: string[],
	config: string | null,
	blockers: string[],
): Promise<string | null> {
	const lines = reading.departments.map(([name]) => name);
	for (const d of [...shared, ...lines])
		if (!fits("department", d))
			blockers.push(`${p}: a department name outside its class`);
	const names = departmentNames(shared, lines).filter((d) =>
		fits("department", d),
	);
	const turns = withDb((db) => rotationOrder(db, p, PATROL, names));
	let capped = false;
	for (const { department: d, cap } of turns) {
		const found = await departmentPage(d, hostRead(reading, d));
		if (found.kind === "failed")
			blockers.push(`${p}: department ${d} ${found.why}`);
		if (found.kind === "none")
			blockers.push(`${p}: department ${d} has no page`);
		if (found.kind !== "page") continue;
		const { page, lint } = found;
		if (lint.reasons.length > 0) {
			blockers.push(`${p}: department ${d} page check failed`);
			continue;
		}
		// a page that works only with a judging document counts as capped where no line names one in the tree
		if (lacksDocument(lint, reading.departments, reading.files, d)) {
			capped = true;
			continue;
		}
		// a law clone page of licenses without the precinct's consent counts as capped
		const consented = licensesAllowed(
			d,
			page.place,
			consents(config, p, "license_precincts"),
		);
		if (consented && (cap > 0 || lint.alarmCheck)) return d;
		capped = true;
	}
	if (!capped) blockers.push(`${p}: skipped-bad-department`);
	return null;
}

const openPatrolOrder = (p: string) =>
	withDb(
		(db) =>
			drizzle(db)
				.select({ id: dispatches.id })
				.from(dispatches)
				.where(
					and(
						eq(dispatches.precinct, p),
						eq(dispatches.role, PATROL),
						isNull(dispatches.issue),
						isNull(dispatches.outcome),
					),
				)
				.get() !== undefined,
	);

// Closes the open orders that nobody took and that no role needs any more; the role of a
// taken order closes it on its own tick. An order is not needed when its stale rule says so,
// when its issue is not in the cache, when its role reads the constitution of a precinct that lacks
// one, or when it is a patrol order whose page needs a document that this tick's reading does
// not name.
function closeUnneeded(
	db: Database,
	eligible: Set<string>,
	lacking: Set<string>,
	undocumented: Set<number>,
	stamp: string,
): Map<string, number> {
	const closed = new Map<string, number>();
	const orm = drizzle(db);
	const close = (id: number) =>
		orm
			.update(dispatches)
			.set({ outcome: "silent", closed_at: stamp })
			.where(
				and(
					eq(dispatches.id, id),
					isNull(dispatches.outcome),
					isNull(dispatches.taken_at),
				),
			)
			.returning({ id: dispatches.id })
			.get() !== undefined;
	const unneeded = (role: string, o: Taken): boolean => {
		if (ROLES[role]?.constitution && lacking.has(o.precinct)) return true;
		if (role === PATROL && undocumented.has(o.id)) return true;
		const input = ROLES[role];
		if (input?.stale === undefined) return false;
		const stage = stageFor(db, input, o);
		return stage === null || input.stale(stage);
	};
	for (const role of Object.keys(ROLES))
		for (const o of takeableOrders(db, role))
			if (eligible.has(o.precinct) && unneeded(role, o) && close(o.id))
				closed.set(role, (closed.get(role) ?? 0) + 1);
	return closed;
}

// One order per case, pull request, waiting issue, patrol visit and oversight visit that needs a role.
// The open-order index is the only bar: a repeat writes nothing.
function writeOrders(
	db: Database,
	targets: { name: string; repo: string }[],
	visits: Map<string, Visit>,
	lacking: Set<string>,
	stamp: string,
): Written[] {
	const repo = new Map(targets.map((p) => [p.name, p.repo]));
	const orm = drizzle(db);
	const written: Written[] = [];
	const add = (
		precinct: string,
		role: string,
		department: string | null,
		issue: number | null,
	) => {
		const order = orm
			.insert(dispatches)
			.values({ at: stamp, precinct, role, department, issue })
			.onConflictDoNothing()
			.returning({ id: dispatches.id })
			.get();
		if (order !== undefined)
			written.push({
				id: order.id,
				precinct,
				repo: repo.get(precinct) ?? "",
				department,
				issue,
				role,
			});
	};
	// a role that cannot work without the constitution gets no order on a precinct that lacks one
	const mayOrder = (role: string, precinct: string) =>
		!(ROLES[role]?.constitution && lacking.has(precinct));
	for (const role of CASE_ROLES)
		for (const e of dueEntries(db, role))
			if (visits.has(e.precinct) && mayOrder(role, e.precinct))
				add(e.precinct, role, null, e.number);
	for (const [p, v] of visits)
		if (v.reading !== null)
			for (const n of intakeWaiting(db, p)) add(p, RESPONSE_UNIT, null, n);
	for (const [p, v] of visits)
		if (v.department !== null) add(p, PATROL, v.department, null);
	for (const p of visits.keys())
		if (mayOrder(OVERSIGHT, p)) add(p, OVERSIGHT, null, null);
	return written;
}

// The untaken patrol orders of the precincts read in this tick whose page needs a judging document.
// A page that fails to read keeps its order and goes to Blockers.
async function undocumentedOrders(
	visits: Map<string, Visit>,
	blockers: string[],
): Promise<Set<number>> {
	const found = new Set<number>();
	const orders = withDb((db) => takeableOrders(db, PATROL));
	for (const o of orders) {
		const reading = visits.get(o.precinct)?.reading;
		const d = o.department;
		if (reading == null || d === null || !fits("department", d)) continue;
		const page = await departmentPage(d, hostRead(reading, d));
		if (page.kind === "failed")
			blockers.push(`${o.precinct}: department ${d} ${page.why}`);
		if (
			page.kind === "page" &&
			lacksDocument(page.lint, reading.departments, reading.files, d)
		)
			found.add(o.id);
	}
	return found;
}

const roleCounts = (counts: Map<string, number>) =>
	Object.keys(JOBS)
		.map((role) => `${role} ${counts.get(role) ?? 0}`)
		.join(", ");

// Steps 5 to 8: read the eligible precincts, close the stale orders, write the orders, end the tick.
// `journal` holds the alarm lines of the start, and the continuation of the same tick has none.
// `handed` holds the readings that the start made, so no command runs twice.
async function finish(
	t: Tick,
	journal: string[],
	config: string | null,
	known: string[] = [],
	handed = new Map<string, Read>(),
): Promise<number> {
	const walked = withDb(weighted);
	const blockers: string[] = [...known];
	const visits = new Map<string, Visit>();
	const fresh = new Set<string>();
	const shared = sharedPages(blockers);
	for (const p of walked) {
		if (!isFresh(p, t.started)) {
			blockers.push(
				`${p.name}: not synced in this tick, issues ${p.synced_at ?? "never"}, pulls ${p.pulls_synced_at ?? "never"}`,
			);
			continue;
		}
		fresh.add(p.name);
		const read =
			handed.get(p.name) ?? (await readPrecinct(p.name, t, blockers));
		const department =
			read.reading === null || openPatrolOrder(p.name)
				? null
				: await chooseDepartment(
						p.name,
						read.reading,
						shared,
						config,
						blockers,
					);
		visits.set(p.name, { ...read, department });
	}
	const undocumented = await undocumentedOrders(visits, blockers);
	const stamp = now();
	const done = withDb((db) =>
		inTransaction(db, () => {
			const orm = drizzle(db);
			// the walk takes time, and a precinct that was removed or paused meanwhile gets no order
			const targets = weighted(db).filter((p) =>
				walked.some((w) => w.name === p.name),
			);
			for (const { name } of walked)
				if (!targets.some((p) => p.name === name)) {
					visits.delete(name);
					fresh.delete(name);
				}
			// the cause stays as it was where a failed command hid the constitution
			for (const [name, v] of visits)
				if (v.reading !== null || v.cause !== null)
					orm
						.update(precincts)
						.set({ constitution_cause: v.cause })
						.where(eq(precincts.name, name))
						.run();
			for (const p of targets)
				orm
					.update(precincts)
					.set({
						sync_failures: fresh.has(p.name)
							? 0
							: sql`${precincts.sync_failures} + 1`,
					})
					.where(eq(precincts.name, p.name))
					.run();
			const alarms = reconcileAlarms(db, stamp, true, fresh);
			const lacking = lackingPrecincts(db);
			const closed = closeUnneeded(
				db,
				new Set(visits.keys()),
				lacking,
				undocumented,
				stamp,
			);
			const written = writeOrders(db, targets, visits, lacking, stamp);
			const byRole = new Map<string, number>();
			for (const o of written)
				byRole.set(o.role, (byRole.get(o.role) ?? 0) + 1);
			const outcome = written.length > 0 ? "ordered" : "silent";
			const report = [
				`Coverage: orders: ${roleCounts(byRole)}; closed stale: ${roleCounts(closed)}; precincts: ${[...visits.keys()].join(", ") || "none"}`,
				"Candidates: none. The duty desk analyses nothing.",
				"Filed: Filed nothing.",
				"Strongest rejected: none.",
				`Blockers: ${blockers.join("; ") || "none"}`,
			];
			const changed = orm
				.update(ticks)
				.set({ ended_at: stamp, outcome, report: report.join("\n") })
				.where(and(eq(ticks.id, t.id), isNull(ticks.ended_at)))
				.returning({ id: ticks.id })
				.get();
			if (changed === undefined)
				throw new Fail(EXIT.USAGE, `no open tick with id ${t.id}`);
			return { alarms, written, outcome, report };
		}),
	);
	return print(t, journal, [
		...done.alarms,
		...done.written.map(orderLine),
		`ended ${done.outcome}`,
		...done.report.map((line) => `report ${line}`),
	]);
}

export async function dutyDeskStart(args: string[]): Promise<number> {
	const { opt } = parseArgs(args, 0, ["role"], START_USAGE);
	if (check("role", opt.role) !== DUTY_DESK) throw usage(START_USAGE);
	const stamp = now();
	const t: Tick = {
		started: stamp,
		id: withDb(
			(db) =>
				drizzle(db)
					.insert(ticks)
					.values({ role: DUTY_DESK, started_at: stamp })
					.returning({ id: ticks.id })
					.get().id,
		),
	};
	// the journal ends a duty desk tick before the role removes its worktrees, so the
	// folder of that tick goes here, at the next start
	withDb((db) => sweepRuns(db, DUTY_DESK));
	// the journal alarms need no host data: every output of the start carries them first
	const alarms = withDb((db) =>
		inTransaction(db, () => reconcileAlarms(db, stamp, true, "journal")),
	);
	const config = readConfig();
	if (config === null)
		return ended(t, alarms, "failed", "config.yaml is missing");
	const login = configValue(config, "acting_login");
	if (login === undefined || !fits("login", login))
		return ended(t, alarms, "failed", "config.yaml has no acting_login");
	const law = await lawCheck(config);
	if (law !== "current" && law !== "self")
		return ended(t, alarms, law.outcome, law.report);
	const selfs: string[] = law === "self" ? ["self law-version"] : [];
	const failures: string[] = [];
	const handed = new Map<string, Read>();
	const notes: string[] = [];
	for (const p of withDb(weighted)) {
		const step = (name: string) =>
			selfs.push(`self ${name} ${p.name} ${p.repo}`);
		const who = await operate(p.name, "identity", call([]));
		if (who.text === null) step("identity");
		else {
			const seen = who.text.replace(/\r?\n$/, "");
			if (asciiLower(seen) !== asciiLower(login))
				return ended(
					t,
					alarms,
					"stopped-identity-changed",
					`Host identity changed at ${p.name}: ${seen}`,
				);
		}
		// a sync command that is missing or fails is a step of the role; the start prints the failure
		for (const kind of ["issues", "pulls"] as const) {
			const synced = await operate(p.name, kind, call([], login));
			if (synced.text !== null) continue;
			step(kind);
			if (!empty(synced)) failures.push(`${p.name}: ${firstLine(synced)}`);
		}
		// a reading command that is missing or fails is a fetch of the role, which leaves a tree to read
		const read = missingCommand(p.name)
			? null
			: await readByCommands(p.name, notes);
		if (typeof read === "string") failures.push(`${p.name}: ${read}`);
		if (read === null || typeof read === "string") step("fetch");
		else handed.set(p.name, read);
	}
	if (selfs.length > 0) return print(t, alarms, [...failures, ...selfs]);
	return finish(t, alarms, config, notes, handed);
}

export async function dutyDeskContinue(args: string[]): Promise<number> {
	const { pos } = parseArgs(args, 1, [], CONTINUE_USAGE);
	const id = count(pos[0], "id", 1);
	const row = openTickOf(id);
	if (row === undefined || row.role !== DUTY_DESK)
		throw new Fail(EXIT.USAGE, `no open tick with id ${id} for this role`);
	const t: Tick = { id, started: row.started_at };
	// the self step of a failing `law-version` command is no stop, so the report names it
	const failing =
		(await lawVersion()) === "failed" ? ["law-version command failed"] : [];
	return finish(t, [], readConfig(), failing);
}

import type { Database } from "bun:sqlite";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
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
import { PATROL, type Taken, takeableOrders } from "./dispatch";
import { dueEntries } from "./due";
import { orderLine, readConfig } from "./input-files";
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
import { treeFile } from "./precedent";
import { rotationOrder } from "./rotation";
import { JOBS } from "./settings";
import { stageFor } from "./tick-start";

const START_USAGE =
	"tick start --role <r> --order <id>|tick start --role duty-desk";
const CONTINUE_USAGE = "tick continue <id>";
const CONSTITUTION = "LAWMAN.md";
const RESPONSE_UNIT = "response-unit";
// the commands that read the constitution and the pages; a precinct without one is read from a tree
const READING_COMMANDS = ["fetch", "files", "file"] as const;
// the revision of a reading from a tree, which no command ever gets
const TREE_REVISION = "tree";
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
type Precinct = {
	name: string;
	repo: string;
	synced_at: string | null;
	pulls_synced_at: string | null;
};
type Reading = {
	revision: string;
	files: string;
	// the folder of the tick's tree of this precinct, which may be absent
	folder: string;
	// the reading came from that tree, not from commands
	fromTree: boolean;
	// the constitution's Departments lines: name and judging path, or `none`
	departments: [string, string][];
};
// What one read of a precinct found. `cause` is the recorded lack of an unusable constitution.
// A read that failed before the constitution has neither a reading nor a cause.
type Read = { reading: Reading | null; cause: Lack | null };
type Visit = Read & { department: string | null };
type Written = Taken & { role: string };
// a reading of the start with the Blockers lines it made
type Handed = { read: Read; notes: string[] };

const call = (args: string[], author = "") => ({ args, author, reset: false });
const firstLine = (r: Operated) =>
	r.blocks[0] !== undefined && "line" in r.blocks[0] ? r.blocks[0].line : "";

const weighted = () =>
	withDb(
		(db) =>
			db
				.query(
					"SELECT name, repo, synced_at, pulls_synced_at FROM precincts WHERE weight > 0 ORDER BY name",
				)
				.all() as Precinct[],
	);

function print(t: Tick, lines: string[]): number {
	out(framed([lines], () => `role=${DUTY_DESK} tick=${t.id}`)[0] ?? "");
	return EXIT.OK;
}

function ended(
	t: Tick,
	alarms: string[],
	outcome: string,
	report: string,
): number {
	withDb((db) =>
		db.run(
			"UPDATE ticks SET ended_at = ?, outcome = ?, report = ? WHERE id = ? AND ended_at IS NULL",
			[now(), outcome, report, t.id],
		),
	);
	return print(t, [...alarms, `ended ${outcome}`, `report ${report}`]);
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

// every plain file under the tree as posix relative paths, `.git` out and no link followed
function treeFiles(tree: string, at = ""): string[] {
	const found: string[] = [];
	for (const e of readdirSync(join(tree, at), { withFileTypes: true })) {
		if (e.name === ".git" || /[\r\n]/.test(e.name)) continue;
		const path = at === "" ? e.name : `${at}/${e.name}`;
		if (e.isDirectory()) found.push(...treeFiles(tree, path));
		else if (e.isFile()) found.push(path);
	}
	return found;
}

const isFolder = (path: string) => {
	try {
		return lstatSync(path).isDirectory();
	} catch {
		return false;
	}
};

// The constitution of a precinct without a command, from the tree that its self fetch made.
function readTree(
	p: string,
	t: Tick,
	blockers: string[],
	lacking: (cause: Lack) => Read,
): Read {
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
		if (!listed(files, CONSTITUTION)) return lacking("missing");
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
	if (lint.reasons.length > 0) return lacking(lackOf(lint.reasons));
	return {
		reading: {
			revision: TREE_REVISION,
			files,
			folder: tree,
			fromTree: true,
			departments: lint.departments,
		},
		cause: null,
	};
}

// A precinct whose constitution is unusable: the cause goes to Blockers and is recorded.
const lackedBy =
	(p: string, blockers: string[]) =>
	(cause: Lack): Read => {
		blockers.push(`${p}: ${SLUG[cause]}`);
		return { reading: null, cause };
	};

// The fetch and the constitution of one precinct by its commands. The line of the failed
// command when one fails, which the role then does itself.
async function readByCommands(
	p: string,
	t: Tick,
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
	return {
		reading: {
			revision,
			files: files.text,
			folder: treeAt(t, p),
			fromTree: false,
			departments: lint.departments,
		},
		cause: null,
	};
}

// The start reads each precinct by its commands. Null when one is missing or fails:
// the role then does the fetch itself and leaves a tree. A failure line goes to `failures`.
async function readAtStart(
	p: string,
	t: Tick,
	blockers: string[],
	failures: string[],
): Promise<Read | null> {
	if (missingCommand(p)) return null;
	const read = await readByCommands(p, t, blockers);
	if (typeof read !== "string") return read;
	failures.push(`${p}: ${read}`);
	return null;
}

// The fetch and the constitution of one precinct. No reading, with the cause in Blockers, when either fails.
// A tree that stands, from the self fetch of the role, is read in place of the commands.
// Without a tree, a missing or failed command goes to Blockers.
async function readPrecinct(
	p: string,
	t: Tick,
	blockers: string[],
): Promise<Read> {
	const lacking = lackedBy(p, blockers);
	if (isFolder(treeAt(t, p)) || missingCommand(p))
		return readTree(p, t, blockers, lacking);
	const read = await readByCommands(p, t, blockers);
	if (typeof read !== "string") return read;
	blockers.push(`${p}: ${read}`);
	return { reading: null, cause: null };
}

// the precinct place through the host operations, or through the tree when the reading came from
// it or the command failed and the tree stands
const hostRead =
	(p: string, reading: Reading, d: string) => async (): Promise<PageRead> => {
		const own = `.lawman/departments/${d}.md`;
		if (!listed(reading.files, own)) return { kind: "none" };
		const inTree = () =>
			treeFile(reading.folder, [".lawman", "departments", `${d}.md`]);
		if (reading.fromTree) return inTree();
		const file = await operate(p, "file", call([reading.revision, own]));
		if (file.text !== null) return { kind: "page", text: file.text };
		return isFolder(reading.folder)
			? inTree()
			: { kind: "failed", why: firstLine(file) };
	};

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
		const found = await departmentPage(d, hostRead(p, reading, d));
		if (found.kind === "failed")
			blockers.push(
				`${p}: department ${d} ${found.why ?? "is not a plain file in the tree"}`,
			);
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
			db
				.query(
					"SELECT 1 FROM dispatches WHERE precinct = ? AND role = ? AND issue IS NULL AND outcome IS NULL",
				)
				.get(p, PATROL) !== null,
	);

// Closes the open orders that nobody took and that no role needs any more; the role of a
// taken order closes it on its own tick. An order is not needed when its stale rule says so,
// when its role reads the constitution of a precinct that lacks one, or when it is a patrol
// order whose page needs a document that this tick's reading does not name.
function closeUnneeded(
	db: Database,
	eligible: Set<string>,
	lacking: Set<string>,
	undocumented: Set<number>,
	stamp: string,
): Map<string, number> {
	const closed = new Map<string, number>();
	const close = db.query(
		`UPDATE dispatches SET outcome = 'silent', closed_at = ?1
     WHERE id = ?2 AND outcome IS NULL AND taken_at IS NULL`,
	);
	const unneeded = (role: string, o: Taken): boolean => {
		if (ROLES[role]?.constitution && lacking.has(o.precinct)) return true;
		if (role === PATROL && undocumented.has(o.id)) return true;
		const input = ROLES[role];
		if (input?.stale === undefined) return false;
		const stage = stageFor(db, input, o);
		return stage !== null && input.stale(stage);
	};
	for (const role of Object.keys(ROLES))
		for (const o of takeableOrders(db, role))
			if (
				eligible.has(o.precinct) &&
				unneeded(role, o) &&
				close.run(stamp, o.id).changes > 0
			)
				closed.set(role, (closed.get(role) ?? 0) + 1);
	return closed;
}

// One order per case, pull request, waiting issue and patrol visit that needs a role.
// The open-order index is the only bar: a repeat writes nothing.
function writeOrders(
	db: Database,
	precincts: Precinct[],
	visits: Map<string, Visit>,
	lacking: Set<string>,
	stamp: string,
): Written[] {
	const repo = new Map(precincts.map((p) => [p.name, p.repo]));
	const insert = db.query(
		`INSERT INTO dispatches (at, precinct, role, department, issue) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO NOTHING`,
	);
	const written: Written[] = [];
	const add = (
		precinct: string,
		role: string,
		department: string | null,
		issue: number | null,
	) => {
		const r = insert.run(stamp, precinct, role, department, issue);
		if (r.changes > 0)
			written.push({
				id: Number(r.lastInsertRowid),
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
	return written;
}

// The untaken patrol orders of the precincts read in this tick whose page needs a judging document.
async function undocumentedOrders(
	visits: Map<string, Visit>,
): Promise<Set<number>> {
	const found = new Set<number>();
	const orders = withDb((db) => takeableOrders(db, PATROL));
	for (const o of orders) {
		const reading = visits.get(o.precinct)?.reading;
		const d = o.department;
		if (reading == null || d === null || !fits("department", d)) continue;
		const page = await departmentPage(d, hostRead(o.precinct, reading, d));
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
	handed = new Map<string, Handed>(),
): Promise<number> {
	const precincts = weighted();
	const blockers: string[] = [...known];
	const visits = new Map<string, Visit>();
	const fresh = new Set<string>();
	const shared = sharedPages(blockers);
	for (const p of precincts) {
		if (!isFresh(p, t.started)) {
			blockers.push(
				`${p.name}: not synced in this tick, issues ${p.synced_at ?? "never"}, pulls ${p.pulls_synced_at ?? "never"}`,
			);
			continue;
		}
		fresh.add(p.name);
		const given = handed.get(p.name);
		if (given !== undefined) blockers.push(...given.notes);
		const read = given?.read ?? (await readPrecinct(p.name, t, blockers));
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
	const undocumented = await undocumentedOrders(visits);
	const stamp = now();
	const done = withDb((db) =>
		inTransaction(db, () => {
			// the cause stays as it was where a failed command hid the constitution
			for (const [name, v] of visits)
				if (v.reading !== null || v.cause !== null)
					db.run("UPDATE precincts SET constitution_cause = ? WHERE name = ?", [
						v.cause,
						name,
					]);
			for (const p of precincts)
				db.run(
					"UPDATE precincts SET sync_failures = CASE WHEN ? THEN 0 ELSE sync_failures + 1 END WHERE name = ?",
					[Number(fresh.has(p.name)), p.name],
				);
			const alarms = reconcileAlarms(db, stamp, true, fresh);
			const lacking = lackingPrecincts(db);
			const closed = closeUnneeded(
				db,
				new Set(visits.keys()),
				lacking,
				undocumented,
				stamp,
			);
			const written = writeOrders(db, precincts, visits, lacking, stamp);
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
			const changed = db.run(
				"UPDATE ticks SET ended_at = ?, outcome = ?, report = ? WHERE id = ? AND ended_at IS NULL",
				[stamp, outcome, report.join("\n"), t.id],
			).changes;
			if (changed === 0)
				throw new Fail(EXIT.USAGE, `no open tick with id ${t.id}`);
			return { alarms, written, outcome, report };
		}),
	);
	return print(t, [
		...journal,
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
		id: withDb((db) =>
			Number(
				db.run("INSERT INTO ticks (role, started_at) VALUES (?, ?)", [
					DUTY_DESK,
					stamp,
				]).lastInsertRowid,
			),
		),
	};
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
	const handed = new Map<string, Handed>();
	for (const p of weighted()) {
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
		const notes: string[] = [];
		const read = await readAtStart(p.name, t, notes, failures);
		if (read === null) step("fetch");
		else handed.set(p.name, { read, notes });
	}
	if (selfs.length > 0) return print(t, [...alarms, ...failures, ...selfs]);
	return finish(t, alarms, config, [], handed);
}

type TickRow = { role: string; started_at: string; ended_at: string | null };

export async function dutyDeskContinue(args: string[]): Promise<number> {
	const { pos } = parseArgs(args, 1, [], CONTINUE_USAGE);
	const id = count(pos[0], "id", 1);
	const row = withDb(
		(db) =>
			db
				.query("SELECT role, started_at, ended_at FROM ticks WHERE id = ?")
				.get(id) as TickRow | null,
	);
	if (row === null || row.ended_at !== null || row.role !== DUTY_DESK)
		throw new Fail(EXIT.USAGE, `no open tick with id ${id} for this role`);
	const t: Tick = { id, started: row.started_at };
	// the self step of a failing `law-version` command is no stop, so the report names it
	const failing =
		(await lawVersion()) === "failed" ? ["law-version command failed"] : [];
	return finish(t, [], readConfig(), failing);
}

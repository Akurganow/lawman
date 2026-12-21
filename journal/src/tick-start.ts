import type { Database } from "bun:sqlite";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { isFresh, reconcileAlarms } from "./alarms";
import { check, count, fits, parseArgs, parsePart, printPart } from "./args";
import { CleanFailed, printCached, type TextKind as Text } from "./cache-text";
import { caseStage } from "./cases";
import { cleanCharacters } from "./clean";
import { consentLine } from "./consent";
import { lackOf, SLUG } from "./constitution";
import { EXIT, Fail, inTransaction, now, open, out, withDb } from "./db";
import { type PageRead, pageAt, placeNumber } from "./department-page";
import { PATROL, type Taken, takeableOrders, takeOrder } from "./dispatch";
import {
	inputChars,
	languageLine,
	orderLine,
	readConfig,
	treeLine,
} from "./input-files";
import { type Block, fencedBlock, framed, pack, render } from "./input-parts";
import { inputOf, type RoleInput, type StageFields } from "./input-roles";
import { intakeStage } from "./intake";
import { lacksDocument, listed } from "./judging-document";
import { configValue } from "./law-sync";
import { lawCheck } from "./law-version";
import { urlOf } from "./link";
import { lintPage, type PageKind, type PageLint, pageLines } from "./lint";
import { asciiLower, stripCr } from "./markers";
import { operate } from "./operations";
import {
	DISMISSAL,
	departmentsField,
	type Header,
	headerOf,
	serves,
} from "./precedent-file";
import { pullLine, stageOf } from "./pull-stage";
import { dispatches, issues, precincts, roles, ticks } from "./schema";

const TICK_INPUT_USAGE = "tick input (<id> [--part <k>]|--role <r> --part <k>)";
const START_USAGE = "tick start --role <r> --order <id>";
const NONE = "-";
const CONSTITUTION = "LAWMAN.md";
const PRECEDENTS = ".lawman/precedents/";
const SELF_PRECEDENTS = `precedents ${PRECEDENTS}`;
// an ended tick prints no foreign text, only the lines that explain the end
const CASE_TEXTS = [
	"title",
	"constitution",
	"department",
	"precedent",
	"issue",
	"pull",
	"comment",
	"relations",
];
const SYNC_STEPS = ["fetch", "issues", "pulls"];
const RELATIONS_SLOT = "relations";
const CACHES = ["issues", "pulls"] as const;

type Stage = StageFields & {
	department: string;
	pull: string;
	sha: string;
	line: string;
};
type Tick = { id: number; role: string };

// the stage of an order from the cache, null when the cache cannot give it
export function stageFor(
	db: Database,
	input: RoleInput,
	o: Taken,
): Stage | null {
	const n = o.issue ?? 0;
	try {
		if (input.stage === "case") return caseStage(db, o.precinct, n);
		if (input.stage === "intake")
			return {
				...intakeStage(db, o.precinct, n),
				department: NONE,
				pull: NONE,
				sha: NONE,
			};
		if (input.stage === "pull") {
			const s = stageOf(db, o.precinct, n);
			return {
				need: s.need,
				state: NONE,
				department: NONE,
				pull: NONE,
				sha: NONE,
				line: pullLine(s),
			};
		}
	} catch (e) {
		if (e instanceof Fail && e.code === EXIT.USAGE) return null;
		throw e;
	}
	return null;
}

// The stage line of a case order and, after it, the link of its issue or pull request when
// the cache holds one. A role copies the link onto the alarm it prints about that case.
function caseLines(
	db: Database,
	input: RoleInput,
	o: Taken,
	stage: Stage,
): string[] {
	const url =
		o.issue === null
			? null
			: urlOf(
					db,
					o.precinct,
					input.number === "pull" ? "pull" : "issue",
					o.issue,
				);
	return url === null
		? [stage.line]
		: [stage.line, `link ${o.precinct}#${o.issue} ${url}`];
}

// the issue or the pull request whose text the role reads, by the table
function textsOf(
	input: RoleInput,
	o: Taken,
	stage: Stage | null,
): [Text, number][] {
	return input.texts.flatMap((kind): [Text, number][] => {
		// the order's number is the issue, or the pull request of a pull request role;
		// the clerk's pull request comes from the stage
		if (kind === "issue" || input.number === "pull")
			return o.issue === null ? [] : [[kind, o.issue]];
		const pull = stage?.pull ?? NONE;
		return pull === NONE ? [] : [[kind, Number(pull)]];
	});
}

async function characters(text: string): Promise<string | null> {
	try {
		return await cleanCharacters(text);
	} catch {
		return null;
	}
}

// the title passes the character layer, the bodies the whole cleaning, as PR 2 prints them
async function addCaseTexts(
	o: Output,
	input: RoleInput,
	order: Taken,
	stage: Stage | null,
	size: number,
): Promise<void> {
	const texts = await withDbAsync((db) =>
		caseTexts(db, order.precinct, textsOf(input, order, stage), size),
	);
	o.add(...texts.blocks);
	o.selfs.push(...texts.selfs);
}

async function caseTexts(
	db: Database,
	precinct: string,
	texts: [Text, number][],
	size: number,
): Promise<{ blocks: Block[]; selfs: string[] }> {
	const blocks: Block[] = [];
	const selfs: string[] = [];
	const orm = drizzle(db);
	for (const [kind, n] of texts) {
		const row =
			kind === "issue"
				? orm
						.select({ title: issues.title })
						.from(issues)
						.where(and(eq(issues.precinct, precinct), eq(issues.issue, n)))
						.get()
				: undefined;
		const cleanTitle = row === undefined ? null : await characters(row.title);
		let cached: Block[] | null = null;
		try {
			cached = await printCached(db, precinct, kind, n, size);
		} catch (e) {
			if (!(e instanceof CleanFailed)) throw e;
		}
		if (cached === null || (kind === "issue" && cleanTitle === null)) {
			selfs.push(`${kind} ${n}`);
			continue;
		}
		if (cleanTitle !== null) blocks.push(fencedBlock("title", cleanTitle));
		blocks.push(...cached);
	}
	return { blocks, selfs };
}

// the lines that open every group of a tick
function opening(config: string | null, t: Tick, order: Taken): Output {
	const o = new Output();
	o.line(languageLine(config));
	o.line(treeLine(t.id));
	o.line(consentLine(config, order.precinct));
	return o;
}

const cachedStage = (input: RoleInput, order: Taken) =>
	input.stage === null ? null : withDb((db) => stageFor(db, input, order));

async function withDbAsync<T>(body: (db: Database) => Promise<T>): Promise<T> {
	const db = open();
	try {
		return await body(db);
	} finally {
		db.close();
	}
}

class Output {
	// a string in the list names a slot that a later step fills
	private readonly items: (Block | string)[] = [];
	private readonly filled = new Map<string, Block[]>();
	readonly selfs: string[] = [];
	get blocks(): Block[] {
		return this.items.flatMap((item) =>
			typeof item === "string" ? (this.filled.get(item) ?? []) : [item],
		);
	}
	add(...blocks: Block[]) {
		this.items.push(...blocks);
	}
	prepend(...blocks: Block[]) {
		this.items.unshift(...blocks);
	}
	line(line: string) {
		this.items.push({ line });
	}
	reserve(slot: string) {
		this.items.push(slot);
	}
	fill(slot: string, blocks: Block[]) {
		this.filled.set(slot, blocks);
	}
	all(): Block[] {
		return [...this.blocks, ...this.selfs.map((s) => ({ line: `self ${s}` }))];
	}
}

function storeParts(t: Tick, blocks: Block[], size: number): string[] {
	const parts = framed(pack(blocks, size), () => `role=${t.role} tick=${t.id}`);
	withDb((db) =>
		drizzle(db)
			.update(ticks)
			.set({ parts: JSON.stringify(parts) })
			.where(eq(ticks.id, t.id))
			.run(),
	);
	return parts;
}

const withoutCaseTexts = (blocks: Block[]) =>
	blocks.filter((b) => !("label" in b && CASE_TEXTS.includes(b.label)));

// One part, whatever its size: the journal ended the tick, the role only answers.
function ended(
	t: Tick,
	o: Output,
	outcome: string,
	report: string,
	order: number | null,
): number {
	const stamp = now();
	withDb((db) =>
		inTransaction(db, () => {
			const orm = drizzle(db);
			orm
				.update(ticks)
				.set({ ended_at: stamp, outcome, report, parts: null })
				.where(and(eq(ticks.id, t.id), isNull(ticks.ended_at)))
				.run();
			if (order !== null)
				orm
					.update(dispatches)
					.set({ outcome, closed_at: stamp })
					.where(and(eq(dispatches.id, order), isNull(dispatches.outcome)))
					.run();
		}),
	);
	const lines = [
		...withoutCaseTexts(o.blocks).flatMap(render),
		`ended ${outcome}`,
		`report ${report}`,
	];
	out(framed([lines], () => `role=${t.role} tick=${t.id}`)[0] ?? "");
	return EXIT.OK;
}

const call = (args: string[], author = "") => ({ args, author, reset: false });

// The host alarms of a precinct whose cache this tick refreshed, else none, and a line for
// each sync of the precinct that this tick did not refresh; `behind` names those caches.
function cacheHead(
	db: Database,
	p: string,
	started: string,
): { alarms: string[]; stale: string[]; behind: (typeof CACHES)[number][] } {
	const row = drizzle(db)
		.select({
			synced_at: precincts.synced_at,
			pulls_synced_at: precincts.pulls_synced_at,
		})
		.from(precincts)
		.where(eq(precincts.name, p))
		.get() ?? { synced_at: null, pulls_synced_at: null };
	const at = { issues: row.synced_at, pulls: row.pulls_synced_at };
	const behind = CACHES.filter((k) => (at[k] ?? "") < started);
	return {
		alarms: isFresh(row, started)
			? reconcileAlarms(db, now(), false, new Set([p]))
			: [],
		stale: behind.map((k) => `unsynced ${p} ${k} synced=${at[k] ?? "never"}`),
		behind,
	};
}

function fieldsFailure(input: RoleInput, order: Taken): string | null {
	if (input.number === "issue" && order.issue === null)
		return "The order has no issue number";
	if (input.number === "pull" && order.issue === null)
		return "The order has no pull request number";
	if (
		input.number === "department" &&
		(order.issue !== null || order.department === null)
	)
		return "The patrol order has an issue number or no department";
	return null;
}

// The lint lines go in a fence of their own. Null when the cleaning failed.
async function lintedPage(
	o: Output,
	kind: PageKind,
	page: string,
	name?: string,
): Promise<{
	passed: boolean;
	reasons: string[];
	lint: PageLint;
} | null> {
	const lint = lintPage(kind, page, name);
	const passed = lint.reasons.length === 0;
	const lines = await characters(pageLines(lint).join("\n"));
	const text = passed ? await characters(page) : "";
	if (lines === null || text === null) return null;
	o.add(fencedBlock("lint", lines));
	if (passed) o.add(fencedBlock(kind, text));
	return { passed, reasons: lint.reasons, lint };
}

// the department of the order or of the stage, `-` for any other source
const departmentFrom = (
	source: string | null,
	order: Taken,
	stage: Stage | null,
) =>
	source === "order"
		? (order.department ?? NONE)
		: source === "stage"
			? (stage?.department ?? NONE)
			: NONE;

const departmentOf = (input: RoleInput, order: Taken, stage: Stage | null) =>
	departmentFrom(input.department, order, stage);

const precedentsOf = (input: RoleInput, order: Taken, stage: Stage | null) =>
	input.precedents === null
		? null
		: departmentFrom(input.precedents, order, stage);

type Status = "decides-nothing" | "in-force";

// Each cached issue of the precinct with the status of a dismissal naming it: a dismissal
// decides nothing while its issue is open or fixed.
const issueLife = (db: Database, precinct: string): Map<number, Status> =>
	new Map(
		drizzle(db)
			.select({
				issue: issues.issue,
				state: issues.state,
				state_reason: issues.state_reason,
			})
			.from(issues)
			.where(eq(issues.precinct, precinct))
			.all()
			.map((r) => [
				r.issue,
				r.state === "OPEN" ||
				(r.state === "CLOSED" && r.state_reason === "COMPLETED")
					? "decides-nothing"
					: "in-force",
			]),
	);

// The status of a dismissal for a role that gets all of them. An issue the cache does not
// hold, or a cache that this tick did not sync, leaves the status unknown.
export function dismissalStatus(
	issue: number | undefined,
	life: Map<number, Status>,
	synced: boolean,
): Status | "not-known" {
	if (issue === undefined) return "in-force";
	return (synced ? life.get(issue) : undefined) ?? "not-known";
}

// Each direct file of the folder, by name, when it serves the department and the
// header passes. A file the journal cannot read leaves one self line, so the role
// reads the folder itself.
async function precedentBlocks(
	o: Output,
	p: string,
	revision: string,
	files: string | null,
	department: string,
	handed: (header: Header) => boolean,
	statusOf: (header: Header) => string | null,
): Promise<void> {
	if (files === null) {
		o.selfs.push(SELF_PRECEDENTS);
		return;
	}
	const names = files
		.split("\n")
		.map(stripCr)
		.filter((f) => f.startsWith(PRECEDENTS) && f.endsWith(".md"))
		.map((f) => f.slice(PRECEDENTS.length, -".md".length))
		.filter((name) => !name.includes("/"))
		.sort();
	let missed = false;
	let shown = 0;
	for (const name of names) {
		const path = `${PRECEDENTS}${name}.md`;
		if (!fits("precedent", name) || !fits("path", path)) {
			missed = true;
			continue;
		}
		const file = await operate(p, "file", call([revision, path]));
		if (file.text === null) {
			o.add(...file.blocks);
			missed = true;
			continue;
		}
		const header = headerOf(file.text);
		if (!serves(header.departments, department) || !handed(header)) continue;
		const text = await characters(file.text);
		if (text === null) {
			missed = true;
			continue;
		}
		const status = header.kind === DISMISSAL ? statusOf(header) : null;
		o.line(
			`precedent ${name} kind=${header.kind} departments=${departmentsField(header.departments)}${header.kind === DISMISSAL ? ` finding=${header.finding ?? NONE}` : ""}${status === null ? "" : ` status=${status}`}`,
		);
		o.add(fencedBlock("precedent", text));
		shown++;
	}
	if (missed) o.selfs.push(SELF_PRECEDENTS);
	else if (shown === 0) o.line("precedents none");
}

// The head line, the fence and the not-read lines of the relations of the order's case or
// pull request; null when the character layer failed. A role reads a case at the sha of
// its analysis when it has one, else at the fetched revision, which is always the tip.
async function relationsBlocks(
	input: RoleInput,
	read: NonNullable<RoleInput["relations"]>,
	order: Taken,
	number: number,
	stage: Stage | null,
	revision: string,
	behind: readonly string[],
): Promise<Block[] | null> {
	const sha = stage?.sha ?? NONE;
	const ref =
		read.ref === "case" && fits("revision", sha) && sha !== NONE
			? sha
			: revision;
	const { relationsOf } = await import("./relations");
	try {
		return (
			await relationsOf({
				precinct: order.precinct,
				work: {
					kind: input.number === "pull" ? "pull" : "issue",
					number,
				},
				ref,
				tip: revision,
				paths: [],
				rulings: read.rulings,
				fold: true,
				synced: {
					issues: !behind.includes("issues"),
					pulls: !behind.includes("pulls"),
				},
			})
		).blocks;
	} catch (e) {
		if (e instanceof CleanFailed) return null;
		throw e;
	}
}

export async function tickStart(args: string[]): Promise<number> {
	const { opt } = parseArgs(args, 0, ["role", "order"], START_USAGE);
	const role = check("role", opt.role);
	const id = count(opt.order, "order", 1);
	const input = inputOf(role);
	if (input === undefined)
		throw new Fail(EXIT.USAGE, `no tick input for role ${role}`);
	const stamp = now();
	const order = withDb((db) =>
		takeableOrders(db, role).find((x) => x.id === id),
	);
	if (order === undefined) {
		out(`order ${id} untakeable`);
		return EXIT.OK;
	}
	const config = readConfig();
	const size = inputChars(config);
	const t: Tick = {
		role,
		// the precinct is on the row from the start, so a stop before the take still counts on it
		id: withDb(
			(db) =>
				drizzle(db)
					.insert(ticks)
					.values({
						role,
						started_at: stamp,
						precinct: order.precinct,
						department: order.department,
					})
					.returning({ id: ticks.id })
					.get().id,
		),
	};
	const o = opening(config, t, order);
	// The journal alarms need no host data: every output of the start carries them first.
	// They are judged once, in the take transaction or at a stop before it. A take or a
	// stop ends the count of no-progress first, so a repeated wake of this run never counts.
	const judge = (db: Database) =>
		o.prepend(
			...reconcileAlarms(db, now(), false, "journal").map((line) => ({ line })),
		);
	const stop = (outcome: string, report: string) => {
		withDb((db) =>
			inTransaction(db, () => {
				drizzle(db)
					.update(roles)
					.set({ checks: 0 })
					.where(eq(roles.name, role))
					.run();
				judge(db);
			}),
		);
		return ended(t, o, outcome, report, null);
	};
	if (config === null) return stop("failed", "config.yaml is missing");
	const login = configValue(config, "acting_login");
	if (login === undefined || !fits("login", login))
		return stop("failed", "config.yaml has no acting_login");
	const law = await lawCheck(config);
	if (law === "self") o.selfs.push("law-version");
	else if (law !== "current") return stop(law.outcome, law.report);
	const p = order.precinct;
	const who = await operate(p, "identity", call([]));
	o.add(...who.blocks);
	if (who.text === null) o.selfs.push("identity");
	else {
		const seen = who.text.replace(/\r?\n$/, "");
		if (asciiLower(seen) !== asciiLower(login))
			return stop("stopped-identity-changed", `Host identity changed: ${seen}`);
	}
	const taken = withDb((db) =>
		inTransaction(db, () => {
			const took = takeOrder(db, role, id, stamp);
			if (took)
				drizzle(db)
					.update(ticks)
					.set({ dispatch: id })
					.where(eq(ticks.id, t.id))
					.run();
			judge(db);
			return took;
		}),
	);
	if (!taken) return ended(t, o, "silent", "No order.", null);
	o.line(orderLine(order));
	const fieldsFailed = fieldsFailure(input, order);
	if (fieldsFailed !== null) return ended(t, o, "failed", fieldsFailed, id);
	const fetched = await operate(p, "fetch", call([]));
	o.add(...fetched.blocks);
	if (fetched.text === null) o.selfs.push("fetch");
	// a command that is missing or fails leaves its step to the role
	for (const kind of CACHES) {
		const synced = await operate(p, kind, call([], login));
		o.add(...synced.blocks);
		if (synced.text === null) o.selfs.push(kind);
	}
	const head = withDb((db) => inTransaction(db, () => cacheHead(db, p, stamp)));
	for (const line of head.alarms) o.line(line);
	// the role does these steps itself, then `tick input` builds the group from the cache
	const handOver = () => {
		out(
			framed([o.all().flatMap(render)], () => `role=${role} tick=${t.id}`)[0] ??
				"",
		);
		return EXIT.OK;
	};
	if (o.selfs.some((s) => SYNC_STEPS.includes(s))) return handOver();
	const revision = (fetched.text ?? "").replace(/\r?\n$/, "");
	const stage = cachedStage(input, order);
	// a cache that cannot give the stage leaves it to the role, as `tick input` does
	if (input.stage !== null && stage === null) {
		o.selfs.push("stage");
		return handOver();
	}
	for (const line of head.stale) o.line(line);
	if (stage !== null) {
		for (const line of withDb((db) => caseLines(db, input, order, stage)))
			o.line(line);
		if (input.stale?.(stage))
			return ended(t, o, "silent", `Order stale: ${stage.line}`, id);
	}
	// the relations stand here, after the stage; they are built last, so a tick that ends first runs no command
	o.reserve(RELATIONS_SLOT);
	let files: string | null = null;
	// the Departments lines of the constitution that passed its check; null when the role reads it
	let departments: [string, string][] | null = null;
	if (input.constitution) {
		const listedFiles = await operate(p, "files", call([revision]));
		if (listedFiles.text === null) {
			o.add(...listedFiles.blocks);
			o.selfs.push("constitution");
		} else {
			files = listedFiles.text;
			if (!listed(files, CONSTITUTION))
				return ended(t, o, SLUG.missing, `No constitution at ${revision}`, id);
			const file = await operate(p, "file", call([revision, CONSTITUTION]));
			if (file.text === null) {
				o.add(...file.blocks);
				o.selfs.push("constitution");
			} else {
				const lint = await lintedPage(o, "constitution", file.text);
				if (lint === null) o.selfs.push("constitution");
				else if (!lint.passed) {
					return ended(
						t,
						o,
						SLUG[lackOf(lint.reasons)],
						`Constitution check failed at ${revision}`,
						id,
					);
				} else departments = lint.lint.departments;
			}
		}
	}
	const d = departmentOf(input, order, stage);
	if (d !== NONE) {
		if (!fits("department", d))
			return ended(
				t,
				o,
				"stopped-bad-department",
				"The department name is not safe",
				id,
			);
		const own = `.lawman/departments/${d}.md`;
		const found =
			files === null
				? null
				: await pageAt(d, async (): Promise<PageRead> => {
						if (!listed(files, own)) return { kind: "none" };
						const file = await operate(p, "file", call([revision, own]));
						if (file.text !== null) return { kind: "page", text: file.text };
						o.add(...file.blocks);
						return { kind: "failed" };
					});
		const page = found?.kind === "page" ? found.page : null;
		const self = found === null || found.kind === "failed";
		if (page !== null)
			o.line(`department ${d} place=${placeNumber(page.place)}`);
		const lint =
			page === null ? null : await lintedPage(o, "department", page.text, d);
		if (self || (page !== null && lint === null))
			o.selfs.push(`department ${d}`);
		else if (lint === null || !lint.passed)
			return ended(
				t,
				o,
				"stopped-bad-department",
				`Department page check failed: ${d}`,
				id,
			);
		// a patrol visit is not needed where its page needs a document that no constitution line names
		else if (
			role === PATROL &&
			files !== null &&
			departments !== null &&
			lacksDocument(lint.lint, departments, files, d)
		)
			return ended(
				t,
				o,
				"silent",
				`Order not needed: department ${d} needs a judging document that the constitution does not name`,
				id,
			);
	}
	const pd = precedentsOf(input, order, stage);
	if (pd !== null) {
		const life =
			input.dismissals === null
				? new Map<number, Status>()
				: withDb((db) => issueLife(db, p));
		// An applying role has no status line to say not-known, so it goes by the cache as
		// the sync left it: only an issue cached as open or fixed withholds a dismissal.
		const handed = (h: Header) =>
			h.kind !== DISMISSAL ||
			input.dismissals === "status" ||
			(input.dismissals === "applying" &&
				(h.issue === undefined || life.get(h.issue) !== "decides-nothing"));
		const statusOf = (h: Header) =>
			input.dismissals === "status"
				? dismissalStatus(h.issue, life, !head.behind.includes("issues"))
				: null;
		await precedentBlocks(o, p, revision, files, pd, handed, statusOf);
	}
	if (input.relations !== null && order.issue !== null) {
		const read = await relationsBlocks(
			input,
			input.relations,
			order,
			order.issue,
			stage,
			revision,
			head.behind,
		);
		if (read === null) o.selfs.push("relations");
		else o.fill(RELATIONS_SLOT, read);
	}
	await addCaseTexts(o, input, order, stage, size);
	out(storeParts(t, o.all(), size)[0] ?? "");
	return EXIT.OK;
}

// the tick with this id, nothing when there is none or it has ended
export const openTick = (id: number) =>
	withDb((db) =>
		drizzle(db)
			.select({
				role: ticks.role,
				started_at: ticks.started_at,
				dispatch: ticks.dispatch,
				parts: ticks.parts,
			})
			.from(ticks)
			.where(and(eq(ticks.id, id), isNull(ticks.ended_at)))
			.get(),
	);

export async function tickInput(args: string[]): Promise<number> {
	if (args[0] === "--role")
		return (await import("./role-entry")).rolePartCommand(args);
	const { pos, opt } = parseArgs(args, 1, [], TICK_INPUT_USAGE, ["part"]);
	const id = count(pos[0], "id", 1);
	const row = openTick(id);
	if (row === undefined)
		throw new Fail(EXIT.USAGE, `no open tick with id ${id}`);
	const stored = JSON.parse(row.parts ?? "[]") as string[];
	// the part asked for; part 1 without the option
	const k = parsePart(opt.part, TICK_INPUT_USAGE);
	// a built group stays as it was, so its constitution and page are not lost
	if (stored.length > 0) return printPart(stored, k);
	const input = inputOf(row.role);
	const orderId = row.dispatch;
	if (input === undefined || orderId === null)
		throw new Fail(EXIT.USAGE, `tick ${id} has no order or input to print`);
	const order = withDb((db) =>
		drizzle(db)
			.select({
				id: dispatches.id,
				precinct: dispatches.precinct,
				repo: precincts.repo,
				department: dispatches.department,
				issue: dispatches.issue,
			})
			.from(dispatches)
			.innerJoin(precincts, eq(precincts.name, dispatches.precinct))
			.where(eq(dispatches.id, orderId))
			.get(),
	);
	if (order === undefined)
		throw new Fail(EXIT.USAGE, `tick ${id} has no order or input to print`);
	const config = readConfig();
	const size = inputChars(config);
	const t: Tick = { id, role: row.role };
	const o = opening(config, t, order);
	const head = withDb((db) =>
		inTransaction(db, () => cacheHead(db, order.precinct, row.started_at)),
	);
	for (const line of [...head.alarms, ...head.stale]) o.line(line);
	const stage = cachedStage(input, order);
	if (input.stage !== null) {
		if (stage === null) o.selfs.push("stage");
		else {
			for (const line of withDb((db) => caseLines(db, input, order, stage)))
				o.line(line);
		}
	}
	// a rebuilt group has no fetched revision, so the role fills in its ref and tip and runs the command
	if (input.relations !== null && order.issue !== null)
		o.line(
			`relations rebuilt: run bin/journal relations ${order.precinct} --ref <ref> --tip <tip> --${input.number === "pull" ? "pull" : "issue"} ${order.issue}${input.relations.rulings ? "" : " --no-rulings"}`,
		);
	if (input.constitution) o.selfs.push("constitution");
	const d = departmentOf(input, order, stage);
	// a name outside its class stays out of the output, the role's own check refuses it
	if (d !== NONE)
		o.selfs.push(fits("department", d) ? `department ${d}` : "department");
	if (input.precedents !== null) o.selfs.push(SELF_PRECEDENTS);
	await addCaseTexts(o, input, order, stage, size);
	return printPart(storeParts(t, o.all(), size), k);
}

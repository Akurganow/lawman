import type { Database } from "bun:sqlite";
import { and, eq, count as rowCount } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { check, count, fits, parsePart, printPart, usage } from "./args";
import { CleanFailed, cleaning } from "./cache-text";
import { leadPlace, rulingCommentOf } from "./cases";
import { cleanCharacters } from "./clean";
import { approvedSpec } from "./closed-specs";
import { EXIT, Fail, LEAD_ORIGIN_FROM, registered, withDb } from "./db";
import type { History } from "./history";
import { inputChars, readConfig } from "./input-files";
import { type Block, fencedBlock, framed, pack } from "./input-parts";
import {
	type HistoryReading,
	historyOf,
	type LinkEntry,
	type LinksReading,
	linksOf,
} from "./kept";
import { symbolOf } from "./leads";
import { byText, decodeIdPart, pathsOf } from "./markers";
import {
	comments,
	issues,
	markers,
	precincts,
	pulls as pullsTable,
} from "./schema";

// The relations of a piece of work: how other records relate to its paths, as lines of the
// journal's own. The facts come from the caches as the last sync left them and from the
// history and links operations; no line is built from a source that was not read.

export type Work = { kind: "issue" | "pull"; number: number };
export type RelationsRequest = {
	precinct: string;
	work: Work | null;
	ref: string;
	tip: string;
	// paths that the caller names besides those of the work
	paths: string[];
	// the clerk's block has no rulings and no specs
	rulings: boolean;
	// the command prints every commit on a line of its own
	fold: boolean;
	// the caches that this entry synced; null for the command, which syncs none
	synced: { issues: boolean; pulls: boolean } | null;
};
export type Relations = {
	// the line before the fence
	head: string;
	// the lines of the fence of kind `relations`
	lines: string[];
	// what the operations printed where they gave no answer: the not-read line or a refusal
	notRead: Block[];
	// the head line, the fence and the not-read lines, ready to print
	blocks: Block[];
};

const NONE = "-";
const FENCE = "relations";
const COURT_KINDS = ["conviction", "acquittal", "referral"];

// a line number or a range; from 0 means a path cited without a line
type Cite = { path: string; from: number; to: number };
type Range = { from: number; to: number };

type Case = {
	issue: number;
	state: string;
	title: string;
	withheld: boolean;
	comments: number;
	lead: { id: string; ord: string } | null;
	leadPath: string | null;
	symbol: string;
	// paths= of the newest marker of each role
	paths: string[];
	ruling: { kind: string; at: string; ord: string } | null;
	// the text that carries the lead; null when there is no lead or the text was not read
	leadText: string | null;
	// the link of the ruling's comment
	rulingUrl: string | null;
};
type PullFacts = {
	number: number;
	sources: number[];
	files: string[] | null;
	trusted: boolean;
	specPaths: string[];
	comments: number;
};
type Snapshot = {
	issuesAt: string | null;
	pullsAt: string | null;
	cases: Map<number, Case>;
	pulls: PullFacts[];
};

// the cache stored these lists after the path class
const pathList = (json: string | null): string[] | null =>
	json === null ? null : (JSON.parse(json) as string[]);

function counts(db: Database, precinct: string, kind: "issue" | "pull") {
	return new Map(
		drizzle(db)
			.select({ number: comments.number, n: rowCount() })
			.from(comments)
			.where(and(eq(comments.precinct, precinct), eq(comments.kind, kind)))
			.groupBy(comments.number)
			.all()
			.map((r) => [r.number, r.n]),
	);
}

function idPlace(id: string): { path: string | null; symbol: string } {
	const [pathPart = "", symbol = ""] = symbolOf(id).split("::");
	const path = decodeIdPart(pathPart);
	return { path: path !== null && fits("path", path) ? path : null, symbol };
}

// One read of the caches: the case facts, the lead texts and the rulings' links come from the
// same state, so a sync that commits meanwhile cannot mix two of them.
const snapshotOf = (db: Database, precinct: string): Snapshot =>
	db.transaction(() => readSnapshot(db, precinct))();

function readSnapshot(db: Database, precinct: string): Snapshot {
	const orm = drizzle(db);
	const synced = orm
		.select({
			synced_at: precincts.synced_at,
			pulls_synced_at: precincts.pulls_synced_at,
		})
		.from(precincts)
		.where(eq(precincts.name, precinct))
		.get() ?? { synced_at: null, pulls_synced_at: null };
	const issueComments = counts(db, precinct, "issue");
	const cases = new Map<number, Case>();
	for (const r of orm
		.select({
			issue: issues.issue,
			state: issues.state,
			title: issues.title,
			withheld: issues.withheld,
		})
		.from(issues)
		.where(eq(issues.precinct, precinct))
		.all())
		cases.set(r.issue, {
			issue: r.issue,
			state: r.state,
			title: r.title,
			withheld: r.withheld === 1,
			comments: issueComments.get(r.issue) ?? 0,
			lead: null,
			leadPath: null,
			symbol: NONE,
			paths: [],
			ruling: null,
			leadText: null,
			rulingUrl: null,
		});
	for (const r of db
		.query(
			`SELECT i.issue, m.lead_id, m.ord ${LEAD_ORIGIN_FROM} AND i.precinct = ?`,
		)
		.all(precinct) as {
		issue: number;
		lead_id: string | null;
		ord: string;
	}[]) {
		const c = cases.get(r.issue);
		if (c === undefined || r.lead_id === null) continue;
		const place = idPlace(r.lead_id);
		c.lead = { id: r.lead_id, ord: r.ord };
		c.leadPath = place.path;
		c.symbol = place.symbol;
	}
	// the markers go oldest first, so the last marker of a role is its newest
	const written = new Map<number, Map<string, string[]>>();
	for (const r of orm
		.select({
			issue: markers.issue,
			role: markers.role,
			stage: markers.stage,
			fields: markers.fields,
			ord: markers.ord,
		})
		.from(markers)
		.where(eq(markers.precinct, precinct))
		.orderBy(markers.ord)
		.all()) {
		const c = cases.get(r.issue);
		if (c === undefined) continue;
		const fields = JSON.parse(r.fields) as Record<string, string>;
		// a newer marker of the role without paths= withdraws the list of an older one
		const byRole = written.get(r.issue) ?? new Map<string, string[]>();
		byRole.set(r.role, Object.hasOwn(fields, "paths") ? pathsOf(fields) : []);
		written.set(r.issue, byRole);
		if (r.role === "court" && COURT_KINDS.includes(r.stage))
			c.ruling = { kind: r.stage, at: fields.at ?? "", ord: r.ord };
	}
	for (const [issue, byRole] of written) {
		const c = cases.get(issue);
		if (c !== undefined) c.paths = [...new Set([...byRole.values()].flat())];
	}
	for (const c of cases.values()) {
		c.leadText = leadText(db, precinct, c);
		if (c.ruling !== null)
			c.rulingUrl =
				rulingCommentOf(db, precinct, c.issue, c.ruling.ord)?.url ?? null;
	}
	const pullComments = counts(db, precinct, "pull");
	const pulls = orm
		.select({
			number: pullsTable.number,
			issues: pullsTable.issues,
			files: pullsTable.files,
			trusted: pullsTable.trusted,
			spec_paths: pullsTable.spec_paths,
		})
		.from(pullsTable)
		.where(eq(pullsTable.precinct, precinct))
		.orderBy(pullsTable.number)
		.all()
		.map((r) => ({
			number: r.number,
			sources: r.issues.split(",").filter(Boolean).map(Number),
			files: pathList(r.files),
			trusted: r.trusted === 1,
			specPaths: pathList(r.spec_paths) ?? [],
			comments: pullComments.get(r.number) ?? 0,
		}));
	return {
		issuesAt: synced.synced_at,
		pullsAt: synced.pulls_synced_at,
		cases,
		pulls,
	};
}

// the text that carries the case's lead: the issue body or the lead comment
function leadText(db: Database, precinct: string, c: Case): string | null {
	if (c.lead === null || c.withheld) return null;
	if (leadPlace(c.lead.ord) === "comment")
		return rulingCommentOf(db, precinct, c.issue, c.lead.ord)?.body ?? null;
	return (
		drizzle(db)
			.select({ body: issues.body })
			.from(issues)
			.where(and(eq(issues.precinct, precinct), eq(issues.issue, c.issue)))
			.get()?.body ?? null
	);
}

const TOKEN = /[A-Za-z0-9._/:-]+/g;
const CITED = /^([^:]+)(?::([1-9][0-9]*)(?:-([1-9][0-9]*))?)?$/;

const citeOf = (token: string): Cite | null => {
	const [path = "", a, b] = token.match(CITED)?.slice(1) ?? [];
	const from = a === undefined ? 0 : Number(a);
	const to = b === undefined ? from : Number(b);
	return fits("path", path) && Number.isSafeInteger(to) && from <= to
		? { path, from, to }
		: null;
};

// The paths that a Markdown text writes in its text and inline code, each with its line or
// range. Code blocks and HTML are no text, so a marker or a quote in them never counts.
// Inline code is exact, so its token stands as written and only then loses a trailing full
// stop or colon. In running text a trailing full stop may end the sentence or belong to the
// path, so both readings stand.
function citationsIn(text: string): Cite[] {
	const found: Cite[] = [];
	visit(unified().use(remarkParse).parse(text), (node) => {
		if (node.type !== "text" && node.type !== "inlineCode") return;
		for (const token of node.value.match(TOKEN) ?? []) {
			const readings = [token, token.replace(/[.:]+$/, "")]
				.map(citeOf)
				.filter((c) => c !== null);
			found.push(
				...(node.type === "inlineCode" ? readings.slice(0, 1) : readings),
			);
		}
	});
	return found;
}

const rangeText = ({ from, to }: Range) =>
	from === 0 ? "" : from === to ? String(from) : `${from}-${to}`;
const citeText = (c: Cite) => `${c.path}:${rangeText(c)}`;
const byRange = (a: Range, b: Range) => a.from - b.from || a.to - b.to;
const byCite = (a: Cite, b: Cite) => byText(a.path, b.path) || byRange(a, b);
function citeList(cites: Cite[]): string {
	const unique = new Map(cites.map((c) => [citeText(c), c]));
	return list([...unique.values()].sort(byCite).map(citeText));
}

const list = (items: string[]) => (items.length === 0 ? NONE : items.join(","));
const sorted = (items: Iterable<string>) => [...new Set(items)].sort(byText);
const ascending = (a: number, b: number) => a - b;

// a foreign string stands as one JSON string; the line separators that JSON leaves raw are escaped
const json = (text: string) =>
	JSON.stringify(text).replace(
		/[\u0085\u2028\u2029]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
	);

type Commit = {
	id: string;
	time: string;
	subject: string;
	// the lines it still owns, by work path
	owned: Map<string, Range[]>;
	// a path that lists it was read in part, so the lines it owns there are not known
	unknown: boolean;
};

// the commits of the histories; those whose id is in `seen` were already listed
function commitsOf(histories: Map<string, History>, seen?: Set<string>) {
	const commits = new Map<string, Commit>();
	for (const [path, h] of histories) {
		for (const change of h.changes) {
			if (seen?.has(change.id)) continue;
			const c = commits.get(change.id) ?? {
				id: change.id,
				time: change.time,
				subject: change.subject,
				owned: new Map<string, Range[]>(),
				unknown: false,
			};
			c.unknown ||= h.partial;
			commits.set(change.id, c);
		}
		for (const o of h.owners) {
			const c = commits.get(o.id);
			if (c === undefined) continue;
			c.owned.set(path, [...(c.owned.get(path) ?? []), o]);
		}
	}
	return commits;
}

const newestFirst = (a: Commit, b: Commit) =>
	byText(b.time, a.time) || byText(a.id, b.id);

// the lines a commit owns, each range under its path when the block has several paths
function ownedText(c: Commit, qualify: boolean): string {
	return [...c.owned]
		.sort(([a], [b]) => byText(a, b))
		.flatMap(([path, ranges]) =>
			ranges
				.toSorted(byRange)
				.map((r) => (qualify ? `${path}:${rangeText(r)}` : rangeText(r))),
		)
		.join(",");
}
const owns = (c: Commit) => [...c.owned.values()].some((r) => r.length > 0);
const linesOf = (c: Commit, qualify: boolean) =>
	c.unknown ? "unknown" : ownedText(c, qualify) || NONE;

type Item = { at: string; rank: number; key: string; lines: string[] };
// newest first; ties by the pull request number, then by the commit id
const newestItems = (a: Item, b: Item) =>
	byText(b.at, a.at) || a.rank - b.rank || byText(a.key, b.key);

// What the work is: its case or pull request, its source cases and its paths.
type Scope = {
	issue: Case | undefined;
	ownPull: PullFacts | undefined;
	sources: Case[];
	paths: string[];
	// the paths that a marker or a spec wrote
	written: Set<string>;
};

// the work's paths; those that a marker or a spec wrote join the cases that name them
function scopeOf(req: RelationsRequest, snap: Snapshot): Scope {
	const { work } = req;
	const issue =
		work?.kind === "issue" ? snap.cases.get(work.number) : undefined;
	const ownPull =
		work?.kind === "pull"
			? snap.pulls.find((p) => p.number === work.number)
			: undefined;
	const workPaths = new Set<string>();
	const written = new Set<string>();
	const sources = (ownPull?.sources ?? []).flatMap(
		(n) => snap.cases.get(n) ?? [],
	);
	for (const c of issue === undefined ? sources : [issue]) {
		if (c.leadPath !== null) workPaths.add(c.leadPath);
		for (const p of c.paths) written.add(p);
	}
	for (const p of ownPull?.specPaths ?? []) written.add(p);
	for (const p of ownPull?.files ?? []) workPaths.add(p);
	for (const p of req.paths) workPaths.add(p);
	for (const p of written) workPaths.add(p);
	return { issue, ownPull, sources, paths: sorted(workPaths), written };
}

// the history of each path at <ref>, and at the tip when it differs, for the paths read at <ref>
type Heard = {
	atRef: Map<string, HistoryReading>;
	atTip: Map<string, HistoryReading>;
};

async function heardOf(req: RelationsRequest, paths: string[]): Promise<Heard> {
	const { precinct, ref, tip } = req;
	const atRef = new Map<string, HistoryReading>();
	for (const path of paths)
		atRef.set(path, await historyOf(precinct, ref, path));
	const atTip = new Map<string, HistoryReading>();
	if (tip !== ref)
		for (const path of paths)
			if (atRef.get(path)?.history != null)
				atTip.set(path, await historyOf(precinct, tip, path));
	return { atRef, atTip };
}

type State = "whole" | "partial" | "unread";
// What each source gave in this entry; an absence line stands only on a source read whole.
// A gap is a reason code of the closing lines, so a line that cannot stand names why.
type Reads = {
	// the issues cache was not synced in this entry
	issues: string | null;
	// the text of some case's lead was withheld or missing, so what it cites is not known
	leads: string | null;
	// the pulls cache was not synced in this entry
	pulls: string | null;
	// some pull request but the work's own carries no files
	files: boolean;
	// some link was read, or none was asked
	links: boolean;
	// a path with no tip of its own to read has the state of <ref>
	history: Map<string, { atRef: State; atTip: State }>;
	// why the work paths were not all read whole and present at <ref> and at the tip
	paths: string[];
};

const stateOf = (r: HistoryReading | undefined): State =>
	r?.history == null ? "unread" : r.history.partial ? "partial" : "whole";
const holds = (r: HistoryReading | undefined) => r?.history?.present === true;

function readsOf(
	req: RelationsRequest,
	snap: Snapshot,
	scope: Scope,
	heard: Heard,
	links: LinksReading | null,
): Reads {
	const same = req.tip === req.ref;
	const history = new Map(
		scope.paths.map((path) => {
			const atRef = stateOf(heard.atRef.get(path));
			const atTip =
				same || atRef === "unread" ? atRef : stateOf(heard.atTip.get(path));
			return [path, { atRef, atTip }] as const;
		}),
	);
	const gaps = new Set<string>();
	for (const [path, s] of history) {
		if (s.atRef === "unread" || s.atTip === "unread")
			gaps.add("history-unread");
		if (s.atRef === "partial" || s.atTip === "partial")
			gaps.add("history-partial");
		if (s.atRef !== "unread" && !holds(heard.atRef.get(path)))
			gaps.add("path-absent-at-ref");
		if (!same && s.atTip !== "unread" && !holds(heard.atTip.get(path)))
			gaps.add("path-gone-at-tip");
	}
	const unsynced = (
		done: boolean | undefined,
		at: string | null,
		code: string,
	) =>
		req.synced === null
			? "last-sync"
			: done === true && at !== null
				? null
				: code;
	return {
		issues: unsynced(req.synced?.issues, snap.issuesAt, "issues-unsynced"),
		leads: [...snap.cases.values()].some(
			(c) => c.lead !== null && c.leadText === null,
		)
			? "lead-unread"
			: null,
		pulls: unsynced(req.synced?.pulls, snap.pullsAt, "pulls-unsynced"),
		files: snap.pulls.some(
			(p) => p.files === null && p.number !== scope.ownPull?.number,
		),
		links:
			links === null ||
			links.blocks.length === 0 ||
			links.entries.length + links.empty.length > 0,
		history,
		paths: sorted(gaps),
	};
}

// Everything the groups print from, read once.
type Facts = {
	req: RelationsRequest;
	snap: Snapshot;
	scope: Scope;
	heard: Heard;
	// each work path with the names that its history gave up to <ref> and up to the tip
	names: Map<string, string[]>;
	// a name to the work paths that hold it
	owners: Map<string, string[]>;
	// the paths read at <ref>
	read: string[];
	// each range stands under its path when the block has several work paths
	qualify: boolean;
	earlier: Map<string, Commit>;
	after: Map<string, Commit>;
	asked: string[];
	links: LinksReading | null;
	linked: Map<string, LinkEntry>;
	emptied: Set<string>;
	reads: Reads;
	// what the operations printed where they gave no answer
	notRead: Block[];
};

async function factsOf(req: RelationsRequest): Promise<Facts> {
	const { precinct } = req;
	const snap = withDb((db) => snapshotOf(db, precinct));
	const scope = scopeOf(req, snap);
	const heard = await heardOf(req, scope.paths);
	const names = new Map(
		scope.paths.map((path) => [
			path,
			sorted([
				path,
				...[heard.atRef.get(path), heard.atTip.get(path)].flatMap(
					(r) => r?.history?.changes.map((c) => c.path) ?? [],
				),
			]),
		]),
	);
	const owners = new Map<string, string[]>();
	for (const [path, all] of names)
		for (const name of all)
			owners.set(name, [...(owners.get(name) ?? []), path]);

	const histories = (from: Map<string, HistoryReading>) =>
		new Map(
			[...from].flatMap(([path, r]) =>
				r.history == null ? [] : [[path, r.history] as const],
			),
		);
	const upTo = histories(heard.atRef);
	const earlier = commitsOf(upTo);
	// a commit seen at <ref> under any path is no change after it
	const earlierIds = new Set(
		[...upTo.values()].flatMap((h) => h.changes.map((c) => c.id)),
	);
	// a history read in part may have dropped the commit, so only a path read whole at <ref>
	// establishes that a commit of its tip history is new
	const wholeAtRef = new Map(
		[...histories(heard.atTip)].filter(
			([path]) => upTo.get(path)?.partial === false,
		),
	);
	const after = commitsOf(wholeAtRef, earlierIds);
	const asked = sorted([...earlier.keys(), ...after.keys()]);
	const links = asked.length === 0 ? null : await linksOf(precinct, asked);
	const notRead = new Map<string, Block>();
	for (const r of [
		...heard.atRef.values(),
		...heard.atTip.values(),
		...(links === null ? [] : [links]),
	])
		for (const b of r.blocks) notRead.set(JSON.stringify(b), b);
	const read = [...upTo.keys()];
	return {
		req,
		snap,
		scope,
		heard,
		names,
		owners,
		read,
		qualify: scope.paths.length > 1,
		earlier,
		after,
		asked,
		links,
		linked: new Map((links?.entries ?? []).map((e) => [e.commit, e])),
		emptied: new Set(links?.empty ?? []),
		reads: readsOf(req, snap, scope, heard, links),
		notRead: [...notRead.values()],
	};
}

type Related = {
	c: Case;
	on: Set<string>;
	rels: string[];
	cites: Cite[];
	cited: Cite[];
	own: Cite[];
	url: string | null;
};

// Group 2: the cases that relate to a path of the work.
function relatedOf(f: Facts): Related[] {
	const { snap, scope, owners, names } = f;
	const { issue, sources, written } = scope;
	const fieldNames = new Set([...written].flatMap((p) => names.get(p) ?? []));
	const leadNames = new Set(
		issue?.leadPath == null ? [] : (names.get(issue.leadPath) ?? []),
	);
	const sourceNumbers = new Set(sources.map((c) => c.issue));
	const workCites = citationsIn(issue?.leadText ?? "");
	const found: Related[] = [];
	for (const c of [...snap.cases.values()].sort((a, b) => a.issue - b.issue)) {
		if (c.issue === issue?.issue) continue;
		const rels = new Set<string>();
		const on = new Set<string>();
		const meet = (rel: string, name: string | null) => {
			for (const p of name === null ? [] : (owners.get(name) ?? [])) {
				rels.add(rel);
				on.add(p);
			}
		};
		meet("path", c.leadPath);
		if (
			c.leadPath !== null &&
			leadNames.has(c.leadPath) &&
			c.symbol !== NONE &&
			c.symbol === issue?.symbol
		)
			rels.add("symbol");
		for (const p of c.paths) meet("paths", p);
		if (c.leadPath !== null && fieldNames.has(c.leadPath)) {
			rels.add("paths");
			for (const p of owners.get(c.leadPath) ?? []) on.add(p);
		}
		// the citations stand as the lead text wrote them; `on` names the work path
		const citations = citationsIn(c.leadText ?? "");
		const cites = citations.filter((x) => owners.has(x.path));
		const own = citations.filter((x) => x.path === c.leadPath);
		for (const x of cites) for (const p of owners.get(x.path) ?? []) on.add(p);
		if (cites.length > 0) rels.add("cites");
		const known = new Set([
			...(c.leadPath === null ? [] : [c.leadPath]),
			...c.paths,
		]);
		const cited = workCites.filter(
			(x) => known.has(x.path) && !owners.has(x.path),
		);
		for (const x of cited) on.add(x.path);
		if (cited.length > 0) rels.add("cited");
		if (sourceNumbers.has(c.issue)) {
			rels.add("source");
			for (const p of [c.leadPath, ...c.paths]) if (p !== null) on.add(p);
		}
		if (rels.size === 0) continue;
		found.push({
			c,
			on,
			rels: sorted(rels),
			cites,
			cited,
			own,
			url: c.rulingUrl,
		});
	}
	return found;
}

const REL_ORDER = ["path", "symbol", "paths", "cites", "cited", "source"];
type Foreign = (text: string) => Promise<string>;

// a foreign string stands as one JSON string after the character layer
function foreigner(): Foreign {
	const clean = new Map<string, string>();
	return async (text) => {
		const known = clean.get(text);
		if (known !== undefined) return json(known);
		const done = await cleaning(() => cleanCharacters(text));
		clean.set(text, done);
		return json(done);
	};
}

// group 1: the paths
function pathLines(f: Facts): string[] {
	return f.scope.paths.map((path) => {
		const h = f.heard.atRef.get(path)?.history;
		return `path ${path} names=${list(f.names.get(path) ?? [])} present=${h == null ? "unknown" : h.present ? "yes" : "no"}`;
	});
}

async function caseLines(
	related: Related[],
	foreign: Foreign,
): Promise<string[]> {
	const lines: string[] = [];
	for (const { c, on, rels, cites, cited, own } of related)
		lines.push(
			`case ${c.issue} state=${c.state} lead=${c.lead?.id ?? NONE} on=${list(sorted(on))} rel=${REL_ORDER.filter((r) => rels.includes(r)).join(",")} cites=${citeList(cites)} cited=${citeList(cited)} own=${citeList(own)} comments=${c.comments} text=${await foreign(c.title)}`,
		);
	return lines;
}

// The closing line of a group, from the gaps that the group depends on: none when the whole
// source was read and nothing was found, incomplete with the reasons when it was not read whole.
// Nothing is closed for a block without paths.
function closing(
	f: Facts,
	name: string,
	gaps: (string | null)[],
	found: boolean,
	more = "",
): string[] {
	const paths = f.scope.paths;
	if (paths.length === 0) return [];
	const codes = sorted(gaps.filter((g) => g !== null));
	if (codes.length > 0)
		return [`${name} incomplete on=${list(paths)} because=${codes.join(",")}`];
	return found ? [] : [`${name} none on=${list(paths)}${more}`];
}

// group 2 closes after its case lines
const caseClosing = (f: Facts, related: Related[]): string[] =>
	closing(
		f,
		"cases",
		[f.reads.issues, f.reads.leads, ...f.reads.paths],
		related.length > 0,
	);

// group 3: rulings; a case without one has none only from an issues cache synced in this entry
function rulingLines(f: Facts, related: Related[]): string[] {
	if (!f.req.rulings) return [];
	const lines: string[] = [];
	const unknown: number[] = [];
	for (const { c, url } of related) {
		if (c.ruling !== null)
			lines.push(
				`ruling ${c.issue} kind=${c.ruling.kind} at=${c.ruling.at} url=${url ?? NONE}`,
			);
		else if (f.reads.issues === null) lines.push(`ruling ${c.issue} none`);
		else unknown.push(c.issue);
	}
	// one line for every case whose missing ruling the cache cannot confirm
	if (unknown.length > 0)
		lines.push(
			`rulings incomplete cases=${unknown.join(",")} because=${f.reads.issues}`,
		);
	return lines;
}

// group 4: open pull requests
function pullLines(f: Facts, related: Related[]): string[] {
	const { snap, scope, owners, reads } = f;
	const relatedOn = new Map(related.map((r) => [r.c.issue, r.on]));
	const lines: string[] = [];
	let writers = 0;
	const writersOn = new Set<string>();
	for (const p of snap.pulls) {
		if (p.number === scope.ownPull?.number) continue;
		const rels: string[] = [];
		const on = new Set<string>();
		for (const n of p.sources) {
			const via =
				n === scope.issue?.issue
					? scope.paths
					: relatedOn.has(n)
						? relatedOn.get(n)
						: null;
			if (via == null) continue;
			if (!rels.includes("source")) rels.push("source");
			for (const path of via) on.add(path);
		}
		const hit = (p.files ?? []).flatMap((file) => owners.get(file) ?? []);
		if (hit.length > 0) {
			rels.push("files");
			for (const path of hit) on.add(path);
		}
		// a writer's pull request is context only: it is counted, never named
		if (rels.length > 0 && !p.trusted) {
			writers++;
			for (const path of on) writersOn.add(path);
		} else if (rels.length > 0)
			lines.push(
				`pull ${p.number} rel=${rels.join(",")} on=${list(sorted(on))} comments=${p.comments}`,
			);
	}
	if (writers > 0)
		lines.push(`pulls writers=${writers} on=${list(sorted(writersOn))}`);
	// a pull request is no absence unless the cache, the files and the paths were read whole
	lines.push(
		...closing(
			f,
			"pulls",
			[
				reads.pulls,
				reads.leads,
				reads.files ? "files-unread" : null,
				...reads.paths,
			],
			lines.length > 0,
			" kept=trusted,writers",
		),
	);
	return lines;
}

// The card of a spec: the rest of the paragraph that starts with this label, as the comment
// format of the spec writer has it.
const CARD_LABEL = "**What is proposed.**";
function cardOf(spec: string): string {
	const card = unified()
		.use(remarkParse)
		.parse(spec)
		.children.filter((node) => node.type === "paragraph")
		.map((p) => spec.slice(p.position?.start.offset, p.position?.end.offset))
		.find((text) => text.startsWith(CARD_LABEL));
	return card?.slice(CARD_LABEL.length).trim() ?? "";
}

// the approved spec of a merged pull request; its card stands while the change is known to own a line
async function specLine(
	f: Facts,
	number: number,
	ownsLines: boolean,
	foreign: Foreign,
): Promise<string[]> {
	const spec = withDb((db) => approvedSpec(db, f.req.precinct, number));
	if (spec === null) return [];
	const card = ownsLines ? cardOf(spec.body) : "";
	return [
		`spec ${number} at=${spec.at} j=${spec.j} versions=${spec.versions} comments=${spec.comments} url=${spec.url ?? NONE}${card === "" ? "" : ` text=${await foreign(card)}`}`,
	];
}

// group 5: the changes up to <ref>, newest first
async function changeLines(f: Facts, foreign: Foreign): Promise<string[]> {
	const { earlier, linked, emptied, qualify } = f;
	if (f.read.length === 0) return [];
	const merged = new Map<
		number,
		{ at: string; title: string; closes: number[]; commits: Commit[] }
	>();
	const items: Item[] = [];
	const folded: Commit[] = [];
	for (const c of [...earlier.values()].sort(newestFirst)) {
		const link = linked.get(c.id);
		if (link !== undefined) {
			for (const p of link.pulls) {
				const m = merged.get(p.number) ?? {
					at: p.mergedAt,
					title: p.title,
					closes: p.closes,
					commits: [],
				};
				m.commits.push(c);
				merged.set(p.number, m);
			}
		} else if (emptied.has(c.id) && !owns(c) && !c.unknown && f.req.fold)
			folded.push(c);
		else
			items.push({
				at: c.time,
				rank: 1,
				key: c.id,
				lines: [
					`${emptied.has(c.id) ? "direct" : "unlinked"} ${c.id} at=${c.time} lines=${linesOf(c, qualify)} text=${await foreign(c.subject)}`,
				],
			});
	}
	for (const [number, m] of merged) {
		const subjects = await Promise.all(
			m.commits.map((c) => foreign(c.subject)),
		);
		items.push({
			at: m.at,
			rank: 0,
			key: String(number).padStart(20, "0"),
			lines: [
				`merged ${number} at=${m.at} closes=${list(m.closes.toSorted(ascending).map(String))} ${m.commits.map((c) => `commit=${c.id}:${linesOf(c, qualify)}`).join(" ")} text={"title":${await foreign(m.title)},"subjects":[${subjects.join(",")}]}`,
				...(f.req.rulings
					? await specLine(f, number, m.commits.some(owns), foreign)
					: []),
			],
		});
	}
	const lines = items.sort(newestItems).flatMap((i) => i.lines);
	if (folded.length > 0)
		lines.push(
			`fold count=${folded.length} ids=${folded.map((c) => c.id).join(",")}`,
		);
	return lines;
}

// group 6: the changes after <ref> up to the tip. The changes that the paths read whole stand;
// a gap in any path closes the group as incomplete after them, because a gap is no absence.
async function afterLines(f: Facts, foreign: Foreign): Promise<string[]> {
	const { req, reads, linked, emptied, qualify } = f;
	if (f.scope.paths.length === 0) return [];
	const states = [...reads.history.values()];
	const gaps = sorted([
		...(states.some((s) => s.atTip === "unread") ? ["history-unread"] : []),
		...(states.some((s) => s.atTip === "partial" || s.atRef === "partial")
			? ["history-partial"]
			: []),
	]);
	const incomplete = `after incomplete on=${list(f.scope.paths)} because=${gaps.join(",")}`;
	if (f.read.length === 0) return [incomplete];
	if (req.tip === req.ref) return ["after none"];
	const lines: string[] = [];
	for (const c of [...f.after.values()].sort(newestFirst)) {
		const link = linked.get(c.id);
		const pull = link
			? list(
					link.pulls
						.map((p) => p.number)
						.toSorted(ascending)
						.map(String),
				)
			: emptied.has(c.id)
				? "none"
				: "unread";
		lines.push(
			`after ${c.id} at=${c.time} pull=${pull} lines=${linesOf(c, qualify)} text=${await foreign(c.subject)}`,
		);
	}
	if (gaps.length > 0) return [...lines, incomplete];
	return lines.length === 0 ? ["after none"] : lines;
}

// a history line names its revision; the tip's line also says whether the path is there
function historyLine(
	path: string,
	revision: string,
	r: HistoryReading | undefined,
	tip: boolean,
): string {
	const h = r?.history;
	if (h == null) return `unread history ${path} at=${revision}`;
	return `read history ${path} at=${revision}${tip ? ` present=${h.present ? "yes" : "no"}` : ""}${h.partial ? " partial" : ""}`;
}

// group 7: what was read
function readLines(f: Facts): string[] {
	const { req, snap, reads } = f;
	const lines = [
		snap.issuesAt === null
			? "unread issues"
			: `read issues synced=${snap.issuesAt}`,
		snap.pullsAt === null
			? "unread pulls"
			: `read pulls synced=${snap.pullsAt}`,
	];
	const bare = snap.pulls.filter((p) => p.files === null);
	if (bare.length > 0)
		lines.push(
			`unread files trusted=${list(
				bare
					.filter((p) => p.trusted)
					.map((p) => p.number)
					.sort(ascending)
					.map(String),
			)} writers=${bare.filter((p) => !p.trusted).length}`,
		);
	for (const path of f.scope.paths) {
		const atRef = f.heard.atRef.get(path);
		lines.push(historyLine(path, req.ref, atRef, false));
		// the tip is read only for a path that was read at <ref>
		if (req.tip !== req.ref && atRef?.history != null)
			lines.push(historyLine(path, req.tip, f.heard.atTip.get(path), true));
	}
	if (f.links !== null) {
		const kept = f.links.entries.filter((e) => e.kept).length;
		lines.push(
			reads.links
				? `read links asked=${f.asked.length} kept=${kept} empty=${f.links.empty.length} unread=${f.links.unread.length}`
				: "unread links",
		);
	}
	return lines;
}

export async function relationsOf(req: RelationsRequest): Promise<Relations> {
	check("precinct", req.precinct);
	check("revision", req.ref);
	check("revision", req.tip);
	for (const path of req.paths) check("path", path);
	const f = await factsOf(req);
	const foreign = foreigner();
	const related = relatedOf(f);
	const lines = [
		...pathLines(f),
		...(await caseLines(related, foreign)),
		...caseClosing(f, related),
		...rulingLines(f, related),
		...pullLines(f, related),
		...(await changeLines(f, foreign)),
		...(await afterLines(f, foreign)),
		...readLines(f),
	];
	const { work, ref, tip } = req;
	const head = `relations work=${work === null ? "paths" : `${work.kind} ${work.number}`} ref=${ref} tip=${tip}`;
	return {
		head,
		lines,
		notRead: f.notRead,
		blocks: [
			{ line: head },
			fencedBlock(FENCE, lines.join("\n")),
			...f.notRead,
		],
	};
}

const RELATIONS_USAGE =
	"relations <precinct> --ref <revision> --tip <revision> [--issue <n> | --pull <m>] [--part <k>] [--no-rulings] <path>...";
const OPTIONS = ["ref", "tip", "issue", "pull", "part"];
const NO_RULINGS = "no-rulings";

// The block for given paths, unfolded and with the rulings and the specs unless --no-rulings, as the last sync left the
// caches. It needs no open tick; the parts are those of `tick input`.
export async function relationsCommand(args: string[]): Promise<number> {
	const [name, ...rest] = args;
	if (name === undefined) throw usage(RELATIONS_USAGE);
	const opt: Record<string, string> = {};
	let rulings = true;
	let at = 0;
	while (rest[at]?.startsWith("--")) {
		const flag = (rest[at] ?? "").slice(2);
		if (flag === NO_RULINGS && rulings) {
			rulings = false;
			at += 1;
			continue;
		}
		const value = rest[at + 1];
		if (!OPTIONS.includes(flag) || flag in opt || value === undefined)
			throw usage(RELATIONS_USAGE);
		opt[flag] = value;
		at += 2;
	}
	const paths = rest.slice(at);
	const [ref, tip] = [opt.ref, opt.tip];
	if (
		ref === undefined ||
		tip === undefined ||
		(opt.issue !== undefined && opt.pull !== undefined)
	)
		throw usage(RELATIONS_USAGE);
	const number = opt.issue ?? opt.pull;
	// the work's own paths come from its records, so paths may be left out beside a work
	if (number === undefined && paths.length === 0) throw usage(RELATIONS_USAGE);
	const k = parsePart(opt.part, RELATIONS_USAGE);
	const work =
		number === undefined
			? null
			: {
					kind:
						opt.issue === undefined ? ("pull" as const) : ("issue" as const),
					number: count(number, opt.issue === undefined ? "pull" : "issue", 1),
				};
	registered(name);
	let block: Relations;
	try {
		block = await relationsOf({
			precinct: name,
			work,
			ref,
			tip,
			paths,
			rulings,
			fold: false,
			synced: null,
		});
	} catch (e) {
		if (e instanceof CleanFailed)
			throw new Fail(
				EXIT.COMMAND,
				"the character layer could not clean a value; read the records yourself",
			);
		throw e;
	}
	// The command builds the block anew at each call, so each part names the whole block: parts
	// that carry different ids come from different blocks.
	const id = new Bun.CryptoHasher("sha256")
		.update(block.lines.join("\n"))
		.digest("hex")
		.slice(0, 8);
	const parts = framed(
		pack(block.blocks, inputChars(readConfig())),
		() => `relations=${name} id=${id}`,
	);
	return printPart(parts, k);
}

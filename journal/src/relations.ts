import type { Database } from "bun:sqlite";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { check, count, fits, parsePart, partOutOfRange, usage } from "./args";
import { CleanFailed, cleaning } from "./cache-text";
import { leadPlace, rulingCommentOf } from "./cases";
import { cleanCharacters } from "./clean";
import { EXIT, Fail, LEAD_ORIGIN_FROM, out, withDb } from "./db";
import type { History } from "./history";
import { inputChars, readConfig } from "./input-files";
import { type Block, fencedBlock, framed, pack } from "./input-parts";
import {
	type HistoryReading,
	historyOf,
	type LinksReading,
	linksOf,
} from "./kept";
import { symbolOf } from "./leads";
import { byText, decodeIdPart, pathsOf } from "./markers";
import { registered } from "./operations";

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
	// the clerk's block has no rulings
	rulings: boolean;
	// the command prints every commit on a line of its own
	fold: boolean;
	// a cache synced at or after this time counts as synced whole in this entry; null: none does
	since: string | null;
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
	// paths= of the newest marker of each role that wrote one
	paths: string[];
	ruling: { kind: string; at: string; ord: string } | null;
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

function pathList(json: string | null): string[] | null {
	if (json === null) return null;
	try {
		const list: unknown = JSON.parse(json);
		return Array.isArray(list) &&
			list.every((p) => typeof p === "string" && fits("path", p))
			? list
			: null;
	} catch {
		return null;
	}
}

function counts(db: Database, precinct: string, kind: "issue" | "pull") {
	return new Map(
		(
			db
				.query(
					"SELECT number, count(*) AS n FROM comments WHERE precinct = ? AND kind = ? GROUP BY number",
				)
				.all(precinct, kind) as { number: number; n: number }[]
		).map((r) => [r.number, r.n]),
	);
}

function idPlace(id: string): { path: string | null; symbol: string } {
	const [pathPart = "", symbol = ""] = symbolOf(id).split("::");
	const path = decodeIdPart(pathPart);
	return { path: path !== null && fits("path", path) ? path : null, symbol };
}

function snapshotOf(db: Database, precinct: string): Snapshot {
	const synced = (db
		.query("SELECT synced_at, pulls_synced_at FROM precincts WHERE name = ?")
		.get(precinct) as {
		synced_at: string | null;
		pulls_synced_at: string | null;
	} | null) ?? { synced_at: null, pulls_synced_at: null };
	const issueComments = counts(db, precinct, "issue");
	const cases = new Map<number, Case>();
	for (const r of db
		.query(
			"SELECT issue, state, title, withheld FROM issues WHERE precinct = ?",
		)
		.all(precinct) as {
		issue: number;
		state: string;
		title: string;
		withheld: number;
	}[])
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
	for (const r of db
		.query(
			"SELECT issue, role, stage, fields, ord FROM markers WHERE precinct = ? ORDER BY ord",
		)
		.all(precinct) as {
		issue: number;
		role: string;
		stage: string;
		fields: string;
		ord: string;
	}[]) {
		const c = cases.get(r.issue);
		if (c === undefined) continue;
		const fields = JSON.parse(r.fields) as Record<string, string>;
		if (Object.hasOwn(fields, "paths")) {
			const byRole = written.get(r.issue) ?? new Map<string, string[]>();
			byRole.set(r.role, pathsOf(fields));
			written.set(r.issue, byRole);
		}
		if (r.role === "court" && COURT_KINDS.includes(r.stage))
			c.ruling = { kind: r.stage, at: fields.at ?? "", ord: r.ord };
	}
	for (const [issue, byRole] of written) {
		const c = cases.get(issue);
		if (c !== undefined) c.paths = [...new Set([...byRole.values()].flat())];
	}
	const pullComments = counts(db, precinct, "pull");
	const pulls = (
		db
			.query(
				"SELECT number, issues, files, trusted, spec_paths FROM pulls WHERE precinct = ?",
			)
			.all(precinct) as {
			number: number;
			issues: string;
			files: string | null;
			trusted: number;
			spec_paths: string;
		}[]
	).map((r) => ({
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
		(
			db
				.query("SELECT body FROM issues WHERE precinct = ? AND issue = ?")
				.get(precinct, c.issue) as { body: string } | null
		)?.body ?? null
	);
}

const TOKEN = /[A-Za-z0-9._/:-]+/g;
const CITED = /^([^:]+)(?::([1-9][0-9]*)(?:-([1-9][0-9]*))?)?$/;

// The paths that a Markdown text writes in its text and inline code, each with its line or
// range. Code blocks and HTML are no text, so a marker or a quote in them never counts.
function citationsIn(text: string): Cite[] {
	const found: Cite[] = [];
	visit(unified().use(remarkParse).parse(text), (node) => {
		if (node.type !== "text" && node.type !== "inlineCode") return;
		for (const token of node.value.match(TOKEN) ?? []) {
			// a sentence's full stop or colon is no part of the citation
			const m = token.replace(/[.:]+$/, "").match(CITED);
			const [path = "", a, b] = m?.slice(1) ?? [];
			const from = a === undefined ? 0 : Number(a);
			const to = b === undefined ? from : Number(b);
			if (
				m !== null &&
				fits("path", path) &&
				Number.isSafeInteger(to) &&
				from <= to
			)
				found.push({ path, from, to });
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
};

function commitsOf(histories: Map<string, History>, since?: Set<string>) {
	const commits = new Map<string, Commit>();
	for (const [path, h] of histories) {
		for (const change of h.changes) {
			if (since?.has(`${path} ${change.id}`)) continue;
			if (!commits.has(change.id))
				commits.set(change.id, {
					id: change.id,
					time: change.time,
					subject: change.subject,
					owned: new Map(),
				});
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

type Item = { at: string; rank: number; key: string; line: string };
// newest first; ties by the pull request number, then by the commit id
const newestItems = (a: Item, b: Item) =>
	byText(b.at, a.at) || a.rank - b.rank || byText(a.key, b.key);

export async function relationsOf(req: RelationsRequest): Promise<Relations> {
	const { precinct, ref, tip } = req;
	check("precinct", precinct);
	check("revision", ref);
	check("revision", tip);
	for (const path of req.paths) check("path", path);
	const snap = withDb((db) => snapshotOf(db, precinct));
	const [work, issue] = [
		req.work,
		req.work?.kind === "issue" ? snap.cases.get(req.work.number) : undefined,
	];
	const ownPull =
		work?.kind === "pull"
			? snap.pulls.find((p) => p.number === work.number)
			: undefined;

	// the work's paths; those that a marker or a spec wrote join the cases that name them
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
	const paths = sorted(workPaths);

	// the history of each path up to <ref> gives its names
	const heard = new Map<string, HistoryReading>();
	for (const path of paths)
		heard.set(path, await historyOf(precinct, ref, path));
	const names = new Map<string, string[]>();
	for (const path of paths) {
		const h = heard.get(path)?.history;
		names.set(path, sorted([path, ...(h?.changes.map((c) => c.path) ?? [])]));
	}
	// a name to the work paths that hold it
	const owners = new Map<string, string[]>();
	for (const [path, all] of names)
		for (const name of all)
			owners.set(name, [...(owners.get(name) ?? []), path]);
	const whole = paths.every((p) => {
		const r = heard.get(p);
		return r?.history != null && !r.history.partial;
	});
	const synced = (at: string | null) =>
		req.since !== null && at !== null && at >= req.since;
	const clean = new Map<string, string>();
	const cleaned = async (text: string) => {
		const known = clean.get(text);
		if (known !== undefined) return known;
		const done = await cleaning(() => cleanCharacters(text));
		clean.set(text, done);
		return done;
	};
	const foreign = async (text: string) => json(await cleaned(text));

	const lines: string[] = [];
	const blocks = new Map<string, Block>();
	const addBlocks = (reading: { blocks: Block[] }) => {
		for (const b of reading.blocks) blocks.set(JSON.stringify(b), b);
	};
	for (const r of heard.values()) addBlocks(r);

	// group 1: the paths
	for (const path of paths) {
		const h = heard.get(path)?.history;
		lines.push(
			`path ${path} names=${list(names.get(path) ?? [])} present=${h == null ? "unknown" : h.present ? "yes" : "no"}`,
		);
	}

	// group 2: other cases
	const fieldNames = new Set([...written].flatMap((p) => names.get(p) ?? []));
	const leadNames = new Set(
		issue?.leadPath == null ? [] : (names.get(issue.leadPath) ?? []),
	);
	const sourceNumbers = new Set(sources.map((c) => c.issue));
	const related = withDb((db) => {
		const workText = issue === undefined ? null : leadText(db, precinct, issue);
		const workCites = workText === null ? [] : citationsIn(workText);
		const found: {
			c: Case;
			on: Set<string>;
			rels: string[];
			cites: Cite[];
			cited: Cite[];
			own: Cite[];
			url: string | null;
		}[] = [];
		for (const c of [...snap.cases.values()].sort(
			(a, b) => a.issue - b.issue,
		)) {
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
			let cites: Cite[] = [];
			let own: Cite[] = [];
			const text = leadText(db, precinct, c);
			const mentions = (all: Iterable<string>) =>
				text !== null && [...all].some((name) => text.includes(name));
			if (
				mentions([
					...owners.keys(),
					...(c.leadPath === null ? [] : [c.leadPath]),
				])
			) {
				const found = citationsIn(text ?? "");
				cites = found
					.filter((f) => owners.has(f.path))
					.flatMap((f) =>
						(owners.get(f.path) ?? []).map((path) => ({ ...f, path })),
					);
				own = found.filter((f) => f.path === c.leadPath);
			}
			for (const f of cites) on.add(f.path);
			if (cites.length > 0) rels.add("cites");
			const known = new Set([
				...(c.leadPath === null ? [] : [c.leadPath]),
				...c.paths,
			]);
			const cited = workCites.filter(
				(f) => known.has(f.path) && !owners.has(f.path),
			);
			for (const f of cited) on.add(f.path);
			if (cited.length > 0) rels.add("cited");
			if (sourceNumbers.has(c.issue)) {
				rels.add("source");
				for (const p of [c.leadPath, ...c.paths]) if (p !== null) on.add(p);
			}
			if (rels.size === 0) continue;
			const ruled =
				c.ruling === null
					? undefined
					: rulingCommentOf(db, precinct, c.issue, c.ruling.ord);
			found.push({
				c,
				on,
				rels: sorted(rels),
				cites,
				cited,
				own,
				url: ruled?.url ?? null,
			});
		}
		return found;
	});
	const REL_ORDER = ["path", "symbol", "paths", "cites", "cited", "source"];
	for (const { c, on, rels, cites, cited, own } of related)
		lines.push(
			`case ${c.issue} state=${c.state} lead=${c.lead?.id ?? NONE} on=${list(sorted(on))} rel=${REL_ORDER.filter((r) => rels.includes(r)).join(",")} cites=${citeList(cites)} cited=${citeList(cited)} own=${citeList(own)} comments=${c.comments} text=${await foreign(c.title)}`,
		);

	// group 3: rulings
	if (req.rulings)
		for (const { c, url } of related) {
			if (c.ruling !== null)
				lines.push(
					`ruling ${c.issue} kind=${c.ruling.kind} at=${c.ruling.at} url=${url ?? NONE}`,
				);
			else if (synced(snap.issuesAt) && whole)
				lines.push(`ruling ${c.issue} none`);
		}

	// group 4: open pull requests
	const relatedOn = new Map(related.map((r) => [r.c.issue, r.on]));
	const others = snap.pulls.filter((p) => p.number !== ownPull?.number);
	let writers = 0;
	const writersOn = new Set<string>();
	let touching = 0;
	for (const p of others) {
		const rels: string[] = [];
		const on = new Set<string>();
		for (const n of p.sources) {
			const via =
				n === issue?.issue ? paths : relatedOn.has(n) ? relatedOn.get(n) : null;
			if (via == null) continue;
			if (!rels.includes("source")) rels.push("source");
			for (const path of via) on.add(path);
		}
		const hit = (p.files ?? []).flatMap((f) => owners.get(f) ?? []);
		if (hit.length > 0) {
			touching++;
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
	if (
		touching === 0 &&
		paths.length > 0 &&
		whole &&
		synced(snap.pullsAt) &&
		others.every((p) => p.files !== null)
	)
		lines.push(`pulls none on=${list(paths)} kept=trusted,writers`);

	// groups 5 and 6: the changes up to <ref>, and after it up to the tip
	const read = paths.filter((p) => heard.get(p)?.history != null);
	const unread = new Set(paths.filter((p) => !read.includes(p)));
	const upTo = new Map(
		read.flatMap((p) => {
			const h = heard.get(p)?.history;
			return h == null ? [] : [[p, h] as const];
		}),
	);
	const atTip = new Map<string, HistoryReading>();
	if (tip !== ref)
		for (const path of read)
			atTip.set(path, await historyOf(precinct, tip, path));
	for (const r of atTip.values()) addBlocks(r);
	const later = new Map<string, History>();
	for (const [path, r] of atTip) {
		if (r.history == null) unread.add(path);
		else later.set(path, r.history);
	}
	const earlier = commitsOf(upTo);
	const earlierIds = new Set(
		[...upTo].flatMap(([path, h]) => h.changes.map((c) => `${path} ${c.id}`)),
	);
	const after = commitsOf(later, earlierIds);
	const asked = sorted([...earlier.keys(), ...after.keys()]);
	const reading: LinksReading | null =
		asked.length === 0 ? null : await linksOf(precinct, asked);
	if (reading !== null) addBlocks(reading);
	const linked = new Map((reading?.entries ?? []).map((e) => [e.commit, e]));
	const emptied = new Set(reading?.empty ?? []);
	const qualify = read.length > 1;

	if (read.length > 0) {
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
			} else if (emptied.has(c.id) && !owns(c) && req.fold) folded.push(c);
			else
				items.push({
					at: c.time,
					rank: 1,
					key: c.id,
					line: `${emptied.has(c.id) ? "direct" : "unlinked"} ${c.id} at=${c.time} lines=${ownedText(c, qualify) || NONE} text=${await foreign(c.subject)}`,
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
				line: `merged ${number} at=${m.at} closes=${list(m.closes.toSorted(ascending).map(String))} ${m.commits.map((c) => `commit=${c.id}:${ownedText(c, qualify) || NONE}`).join(" ")} text={"title":${await foreign(m.title)},"subjects":[${subjects.join(",")}]}`,
			});
		}
		lines.push(...items.sort(newestItems).map((i) => i.line));
		if (folded.length > 0)
			lines.push(
				`fold count=${folded.length} ids=${folded.map((c) => c.id).join(",")}`,
			);

		// group 6: only when every path's history at the tip was read, a gap is no absence
		if (tip === ref || (atTip.size === read.length && unread.size === 0)) {
			const changes = [...after.values()].sort(newestFirst);
			if (
				changes.length === 0 &&
				(tip === ref || [...later.values()].every((h) => !h.partial))
			)
				lines.push("after none");
			for (const c of changes) {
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
					`after ${c.id} at=${c.time} pull=${pull} lines=${ownedText(c, qualify) || NONE} text=${await foreign(c.subject)}`,
				);
			}
		}
	}

	// group 7: what was read
	lines.push(
		snap.issuesAt === null
			? "unread issues"
			: `read issues synced=${snap.issuesAt}`,
		snap.pullsAt === null
			? "unread pulls"
			: `read pulls synced=${snap.pullsAt}`,
	);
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
	for (const path of paths) {
		const [first, second] = [heard.get(path), atTip.get(path)];
		if (first?.from != null)
			lines.push(`read history ${path} at=${ref} ${first.from}`);
		if (second?.from != null)
			lines.push(`read history ${path} at=${tip} ${second.from}`);
		if (unread.has(path)) lines.push(`unread history ${path}`);
	}
	if (reading !== null) {
		const kept = reading.entries.filter((e) => e.kept).length;
		lines.push(
			reading.blocks.length > 0
				? "unread links"
				: `read links asked=${asked.length} kept=${kept} empty=${reading.empty.length} unread=${reading.unread.length}`,
		);
	}

	const head = `relations work=${work === null ? "paths" : `${work.kind} ${work.number}`} ref=${ref} tip=${tip}`;
	const notRead = [...blocks.values()];
	return {
		head,
		lines,
		notRead,
		blocks: [{ line: head }, fencedBlock(FENCE, lines.join("\n")), ...notRead],
	};
}

const RELATIONS_USAGE =
	"relations <precinct> --ref <revision> --tip <revision> [--issue <n> | --pull <m>] [--part <k>] <path>...";
const OPTIONS = ["ref", "tip", "issue", "pull", "part"];

// The block for given paths, unfolded and with the rulings, as the last sync left the
// caches. It needs no open tick; the parts are those of `tick input`.
export async function relationsCommand(args: string[]): Promise<number> {
	const [name, ...rest] = args;
	if (name === undefined) throw usage(RELATIONS_USAGE);
	const opt: Record<string, string> = {};
	let at = 0;
	while (rest[at]?.startsWith("--")) {
		const flag = (rest[at] ?? "").slice(2);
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
	check("precinct", name);
	check("revision", ref);
	check("revision", tip);
	for (const path of paths) check("path", path);
	const work =
		number === undefined
			? null
			: {
					kind:
						opt.issue === undefined ? ("pull" as const) : ("issue" as const),
					number: count(number, opt.issue === undefined ? "pull" : "issue", 1),
				};
	registered(name);
	let blocks: Block[];
	try {
		blocks = (
			await relationsOf({
				precinct: name,
				work,
				ref,
				tip,
				paths,
				rulings: true,
				fold: false,
				since: null,
			})
		).blocks;
	} catch (e) {
		if (e instanceof CleanFailed)
			throw new Fail(
				EXIT.COMMAND,
				"the character layer could not clean a value; read the records yourself",
			);
		throw e;
	}
	const parts = framed(
		pack(blocks, inputChars(readConfig())),
		() => `relations=${name}`,
	);
	const part = parts[k - 1];
	if (part === undefined) throw partOutOfRange(k, parts.length);
	out(part);
	return EXIT.OK;
}

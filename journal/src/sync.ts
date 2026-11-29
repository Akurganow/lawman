import type { Database } from "bun:sqlite";
import { answerOf, hasMarkerLine, MARKER_PREFIX } from "./answer";
import { check, parseArgs, usage } from "./args";
import {
	cleanTexts,
	dropComments,
	type HostText,
	storeComments,
	type TextDone,
	withheldCount,
} from "./cache-text";
import {
	EXIT,
	Fail,
	inTransaction,
	isConstraint,
	now,
	out,
	readStdin,
	withDb,
} from "./db";
import { excludedAuthors, readConfig, trustedAuthors } from "./input-files";
import {
	asciiLower,
	collectIssueMarkers,
	fencedLines,
	isTrusted,
	stripCr,
} from "./markers";
import { syncPulls } from "./pulls";
import { readIssues, type SyncIssue, syncInput } from "./sync-issues";

const SYNC_USAGE = "sync <precinct> --author <login> [--reset | --pulls]";

type SyncStats = {
	issues: number;
	leads: number;
	markers: number;
	invalid: number;
	foreign: number;
};

const shapedLines = (text: string) =>
	text.split("\n").filter((l) => l.startsWith(MARKER_PREFIX)).length;

// a foreign line inside a code fence is a quote, as for a trusted author, and counts nowhere
function foreignLines(text: string): number {
	const lines = text.split("\n").map(stripCr);
	const hidden = fencedLines(lines);
	return lines.filter((l, i) => !hidden[i] && l.startsWith(MARKER_PREFIX))
		.length;
}

// Marker-shaped lines of the issue, split by whether their carrier's author is trusted.
function markerShaped(issue: SyncIssue, trusted: ReadonlySet<string>) {
	const carriers = [
		{ author: issue.author, body: issue.body },
		...issue.comments,
	];
	const count = { byTrusted: 0, foreign: 0 };
	for (const { author, body } of carriers)
		if (isTrusted(trusted, author?.login ?? "")) {
			count.byTrusted += shapedLines(body);
		} else count.foreign += foreignLines(body);
	return count;
}

// The newest comment by the issue author that carries no marker line.
function repliedAt(issue: SyncIssue): string | null {
	const author = asciiLower(issue.author?.login ?? "");
	const times = issue.comments
		.filter(
			(c) =>
				asciiLower(c.author?.login ?? "") === author && !hasMarkerLine(c.body),
		)
		.map((c) => c.createdAt);
	return times.sort().at(-1) ?? null;
}

type Trust = { trusted: ReadonlySet<string>; writers: Set<string> };

function storeMarkers(
	db: Database,
	name: string,
	issue: SyncIssue,
	trusted: ReadonlySet<string>,
	stats: SyncStats,
): void {
	const { markers, leadOrigin } = collectIssueMarkers(issue, trusted);
	for (const { ord, marker } of markers) {
		const isLead = marker.stage === "lead";
		db.run(
			"INSERT INTO markers (precinct, issue, ord, role, stage, department, lead_id, fields, raw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
			[
				name,
				issue.number,
				ord,
				marker.role,
				marker.stage,
				isLead ? (marker.fields.department ?? null) : null,
				isLead ? (marker.fields.id ?? null) : null,
				JSON.stringify(marker.fields),
				marker.raw,
			],
		);
	}
	stats.leads += leadOrigin ? 1 : 0;
	stats.markers += markers.length;
	const shaped = markerShaped(issue, trusted);
	stats.invalid +=
		shaped.byTrusted -
		markers.filter((m) => m.marker.fields.legacy === undefined).length;
	stats.foreign += shaped.foreign;
}

const issueText = (issue: SyncIssue): HostText => ({
	body: issue.body,
	comments: issue.comments.map((c) => ({
		id: c.id,
		author: c.author?.login ?? null,
		at: c.createdAt,
		body: c.body,
	})),
});

function storeIssue(
	db: Database,
	name: string,
	issue: SyncIssue,
	text: TextDone,
	trust: Trust,
	stats: SyncStats,
): void {
	const answer = answerOf(issue, trust.trusted, trust.writers);
	db.run(
		"INSERT INTO issues (precinct, issue, state, state_reason, title, created_at, closed_at, replied_at, answer, answer_id, body, url, raw_sha, withheld) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		[
			name,
			issue.number,
			issue.state,
			issue.stateReason,
			issue.title,
			issue.createdAt,
			issue.closedAt,
			repliedAt(issue),
			answer?.answer ?? null,
			answer?.id ?? null,
			text.body.text,
			issue.url,
			text.body.sha,
			Number(text.body.withheld),
		],
	);
	storeComments(db, name, "issue", issue.number, text.comments, syncInput);
	storeMarkers(db, name, issue, trust.trusted, stats);
	stats.issues++;
}

function replaceCache(
	db: Database,
	name: string,
	trust: Trust,
	issues: SyncIssue[],
	texts: Map<SyncIssue, TextDone>,
	reset: boolean,
): SyncStats {
	const stats: SyncStats = {
		issues: 0,
		leads: 0,
		markers: 0,
		invalid: 0,
		foreign: 0,
	};
	if (!db.query("SELECT 1 FROM precincts WHERE name = ?").get(name))
		throw new Fail(EXIT.USAGE, `unknown precinct: ${name}`);
	const cached = db
		.query("SELECT count(*) AS n FROM issues WHERE precinct = ?")
		.get(name) as { n: number };
	if (issues.length === 0 && cached.n > 0 && !reset)
		throw syncInput("empty list over a filled cache needs --reset");
	db.run("DELETE FROM markers WHERE precinct = ?", [name]);
	db.run("DELETE FROM issues WHERE precinct = ?", [name]);
	dropComments(db, name, "issue");
	for (const [issue, text] of texts)
		storeIssue(db, name, issue, text, trust, stats);
	db.run(
		"UPDATE precincts SET synced_at = ?, foreign_markers = ? WHERE name = ?",
		[now(), stats.foreign, name],
	);
	return stats;
}

// removes one flag from the list, and says whether it was there; a repeat is a usage error
function takeFlag(args: string[], flag: string): [string[], boolean] {
	const rest = args.filter((a) => a !== flag);
	if (args.length - rest.length > 1) throw usage(SYNC_USAGE);
	return [rest, rest.length < args.length];
}

// Each text is cleaned before the transaction, alone, and only when it changed. A text that fails is stored withheld.
export async function syncIssues(
	name: string,
	login: string,
	input: string,
	reset: boolean,
): Promise<string> {
	const { writers, issues } = readIssues(input);
	const config = readConfig();
	const excludedLogins = excludedAuthors(config, name);
	const kept = issues.filter(
		(issue) =>
			issue.author === null ||
			!excludedLogins.has(asciiLower(issue.author.login)),
	);
	const cleaned = await cleanTexts(
		name,
		kept.map((issue) => ({ item: issue, text: issueText(issue) })),
	);
	const texts = new Map(cleaned.map(({ item, done }) => [item, done]));
	return withDb((db) => {
		let stats: SyncStats;
		try {
			stats = inTransaction(db, () =>
				replaceCache(
					db,
					name,
					{ trusted: trustedAuthors(config, login), writers },
					issues,
					texts,
					reset,
				),
			);
		} catch (e) {
			if (!isConstraint(e)) throw e;
			throw syncInput(
				"the issues break a cache constraint, for example a repeated number",
			);
		}
		const held = withheldCount(cleaned);
		const excluded = issues.length - kept.length;
		return `issues=${stats.issues} leads=${stats.leads} markers=${stats.markers} invalid=${stats.invalid}${stats.foreign > 0 ? ` foreign=${stats.foreign}` : ""}${excluded > 0 ? ` excluded=${excluded}` : ""}${held > 0 ? ` withheld=${held}` : ""}`;
	});
}

export async function sync(args: string[]): Promise<number> {
	const [withoutReset, reset] = takeFlag(args, "--reset");
	const [rest, pulls] = takeFlag(withoutReset, "--pulls");
	if (reset && pulls) throw usage(SYNC_USAGE);
	const { pos, opt } = parseArgs(rest, 1, ["author"], SYNC_USAGE);
	const name = check("precinct", pos[0]);
	const login = check("login", opt.author);
	const input = readStdin();
	out(
		pulls
			? await syncPulls(name, login, input)
			: await syncIssues(name, login, input, reset),
	);
	return EXIT.OK;
}

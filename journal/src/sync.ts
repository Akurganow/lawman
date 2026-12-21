import type { Database } from "bun:sqlite";
import { count, eq } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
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
	inTransaction,
	isConstraint,
	now,
	out,
	readStdin,
	requirePrecinct,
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
import {
	issues as issuesTable,
	markers as markersTable,
	precincts,
} from "./schema";
import { readIssues, type SyncIssue, syncInput } from "./sync-issues";

const SYNC_USAGE = "sync <precinct> --author <login> [--reset | --pulls]";

type SyncStats = {
	issues: number;
	leads: number;
	markers: number;
	invalid: number;
	foreign: number;
};

// a marker-shaped line inside a code fence is a quote, as `extractMarkers` treats it, and counts nowhere
function shapedLines(text: string): number {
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
		} else count.foreign += shapedLines(body);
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
	orm: BunSQLiteDatabase,
	name: string,
	issue: SyncIssue,
	trusted: ReadonlySet<string>,
	stats: SyncStats,
): void {
	const { markers, leadOrigin } = collectIssueMarkers(issue, trusted);
	for (const { ord, marker } of markers) {
		const isLead = marker.stage === "lead";
		orm
			.insert(markersTable)
			.values({
				precinct: name,
				issue: issue.number,
				ord,
				role: marker.role,
				stage: marker.stage,
				department: isLead ? (marker.fields.department ?? null) : null,
				lead_id: isLead ? (marker.fields.id ?? null) : null,
				fields: JSON.stringify(marker.fields),
				raw: marker.raw,
			})
			.run();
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
	orm: BunSQLiteDatabase,
	name: string,
	issue: SyncIssue,
	text: TextDone,
	trust: Trust,
	stats: SyncStats,
): void {
	const answer = answerOf(issue, trust.trusted, trust.writers);
	orm
		.insert(issuesTable)
		.values({
			precinct: name,
			issue: issue.number,
			state: issue.state,
			state_reason: issue.stateReason,
			title: issue.title,
			created_at: issue.createdAt,
			closed_at: issue.closedAt,
			replied_at: repliedAt(issue),
			answer: answer?.answer ?? null,
			answer_id: answer?.id ?? null,
			body: text.body.text,
			url: issue.url,
			raw_sha: text.body.sha,
			withheld: Number(text.body.withheld),
		})
		.run();
	storeComments(orm, name, "issue", issue.number, text.comments, syncInput);
	storeMarkers(orm, name, issue, trust.trusted, stats);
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
	requirePrecinct(db, name);
	const orm = drizzle(db);
	const cached = orm
		.select({ n: count() })
		.from(issuesTable)
		.where(eq(issuesTable.precinct, name))
		.get();
	if (issues.length === 0 && (cached?.n ?? 0) > 0 && !reset)
		throw syncInput("empty list over a filled cache needs --reset");
	orm.delete(markersTable).where(eq(markersTable.precinct, name)).run();
	orm.delete(issuesTable).where(eq(issuesTable.precinct, name)).run();
	dropComments(orm, name, "issue");
	for (const [issue, text] of texts)
		storeIssue(orm, name, issue, text, trust, stats);
	orm
		.update(precincts)
		.set({ synced_at: now(), foreign_markers: stats.foreign })
		.where(eq(precincts.name, name))
		.run();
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

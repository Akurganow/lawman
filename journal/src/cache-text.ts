import type { Database } from "bun:sqlite";
import { and, eq, isNotNull } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import pkg from "../package.json";
import { fits } from "./args";
import { cleanCharacters, countSecretMarks } from "./clean";
import { cleanEach } from "./clean-run";
import { keptComments } from "./closed-specs";
import { type Fail, isConstraint, withDb } from "./db";
import {
	type Block,
	cutToFit,
	type FencedBlock,
	fencedBlock,
} from "./input-parts";
import { comments, issues, pulls } from "./schema";

export type TextKind = "issue" | "pull";
export type CommentText = {
	id: string;
	author: string | null;
	at: string;
	body: string;
	url?: string | null | undefined;
};
export type HostText = { body: string; comments: CommentText[] };

// A cleaned text with the hash of the raw text it came from, so the same raw text is cleaned once.
type Done = { text: string; sha: string; withheld: boolean };
type CommentDone = Omit<CommentText, "body"> & { done: Done };
export type TextDone = { body: Done; comments: CommentDone[] };

// a library error can quote the input, so each caller prints its own message
export class CleanFailed extends Error {}

// the hash covers the journal version, so a new cleaning cleans again what the old one cleaned
const shaOf = (raw: string) =>
	new Bun.CryptoHasher("sha256").update(`${pkg.version}\n${raw}`).digest("hex");

// what the cache of the precinct holds, by the hash of the raw text each cleaned text came from
function priorTexts(db: Database, precinct: string): Map<string, Done> {
	const orm = drizzle(db);
	const prior = new Map<string, Done>();
	for (const table of [issues, pulls, comments])
		for (const r of orm
			.select({
				sha: table.raw_sha,
				text: table.body,
				withheld: table.withheld,
			})
			.from(table)
			.where(and(eq(table.precinct, precinct), isNotNull(table.raw_sha)))
			.all()) {
			const sha = r.sha as string;
			prior.set(sha, { text: r.text, sha, withheld: r.withheld === 1 });
		}
	return prior;
}

// The texts of one sync, each cleaned alone and only when the cache holds no cleaning of the same raw text.
// A text that cannot be cleaned, or does not finish in time, comes back withheld.
export async function cleanTexts<I>(
	precinct: string,
	items: { item: I; text: HostText }[],
): Promise<{ item: I; done: TextDone }[]> {
	const prior = withDb((db) => priorTexts(db, precinct));
	const raws = items.flatMap(({ text }) => [
		text.body,
		...text.comments.map((c) => c.body),
	]);
	const cleaned = await cleanEach(raws.filter((r) => !prior.has(shaOf(r))));
	const doneOf = (raw: string): Done => {
		const sha = shaOf(raw);
		const c = cleaned.get(raw);
		return c === undefined
			? (prior.get(sha) as Done)
			: { text: c.text, sha, withheld: c.withheld };
	};
	return items.map(({ item, text }) => ({
		item,
		done: {
			body: doneOf(text.body),
			comments: text.comments.map(({ id, author, at, body, url }) => ({
				id,
				author,
				at,
				url,
				done: doneOf(body),
			})),
		},
	}));
}

export const withheldCount = (cleaned: { done: TextDone }[]) =>
	cleaned.reduce(
		(n, { done }) =>
			n +
			Number(done.body.withheld) +
			done.comments.filter((c) => c.done.withheld).length,
		0,
	);

export async function cleaning<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch {
		throw new CleanFailed();
	}
}

export function dropComments(
	orm: BunSQLiteDatabase,
	precinct: string,
	kind: TextKind,
) {
	orm
		.delete(comments)
		.where(and(eq(comments.precinct, precinct), eq(comments.kind, kind)))
		.run();
}

export function storeComments(
	orm: BunSQLiteDatabase,
	precinct: string,
	kind: TextKind,
	number: number,
	texts: CommentDone[],
	reject: (why: string) => Fail,
): void {
	for (const c of texts) {
		try {
			orm
				.insert(comments)
				.values({
					precinct,
					kind,
					number,
					id: c.id,
					author: c.author,
					at: c.at,
					body: c.done.text,
					raw_sha: c.done.sha,
					withheld: Number(c.done.withheld),
					url: c.url ?? null,
				})
				.run();
		} catch (e) {
			if (!isConstraint(e)) throw e;
			throw reject(`a comment id repeats on #${number}`);
		}
	}
}

// id and author come from the host, so they stay inside the fence as JSON strings
async function header(c: CommentText): Promise<string> {
	const author =
		c.author === null
			? "null"
			: JSON.stringify(await cleanCharacters(c.author));
	return `id=${JSON.stringify(await cleanCharacters(c.id))} author=${author}`;
}

// The text of a case: the body of an issue or pull request, or one comment by
// its time and its number among the comments of that time, counted from 1 in id order.
// `all` names every text that the journal holds of a pull request.
export type TextKey = {
	precinct: string;
	kind: TextKind;
	number: number;
	part: "body" | "all" | { at: string; j: number };
};

const textWords = (k: TextKey): string[] => [
	k.precinct,
	k.kind,
	String(k.number),
	...(typeof k.part === "string"
		? [k.part]
		: ["comment", k.part.at, String(k.part.j)]),
];

// the line of a cut text that names the whole text, in the words `text` takes
export const fullLine = (k: TextKey) => `full text ${textWords(k).join(" ")}`;

// the words of a `full` line after `full text`, null when they name no text
export function parseTextWords(words: string[]): TextKey | null {
	const [precinct = "", kind, number = "", what, at = "", j = ""] = words;
	if (!fits("precinct", precinct) || !fits("number", number)) return null;
	if (kind !== "issue" && kind !== "pull") return null;
	const key: Omit<TextKey, "part"> = {
		precinct,
		kind,
		number: Number(number),
	};
	if (what === "body" && words.length === 4) return { ...key, part: "body" };
	if (what === "all" && kind === "pull" && words.length === 4)
		return { ...key, part: "all" };
	if (
		what === "comment" &&
		words.length === 6 &&
		/^\S+$/.test(at) &&
		fits("number", j)
	)
		return { ...key, part: { at, j: Number(j) } };
	return null;
}

function bodyOf(
	db: Database,
	{ precinct, kind, number }: Omit<TextKey, "part">,
): string | null {
	const orm = drizzle(db);
	const row =
		kind === "issue"
			? orm
					.select({ body: issues.body })
					.from(issues)
					.where(and(eq(issues.precinct, precinct), eq(issues.issue, number)))
					.get()
			: orm
					.select({ body: pulls.body })
					.from(pulls)
					.where(and(eq(pulls.precinct, precinct), eq(pulls.number, number)))
					.get();
	return row?.body ?? null;
}

// The cached comments of an issue or a pull request, by time and then by id.
const cachedComments = (
	db: Database,
	{ precinct, kind, number }: Omit<TextKey, "part">,
) =>
	drizzle(db)
		.select({
			id: comments.id,
			author: comments.author,
			at: comments.at,
			body: comments.body,
		})
		.from(comments)
		.where(
			and(
				eq(comments.precinct, precinct),
				eq(comments.kind, kind),
				eq(comments.number, number),
			),
		)
		.orderBy(comments.at, comments.id)
		.all();
type CommentRow = ReturnType<typeof cachedComments>[number];

// A comment's block carries its `comment at=` line.
async function commentBlock(c: CommentRow): Promise<FencedBlock> {
	return fencedBlock(
		"comment",
		`${await header(c)}\n${c.body}`,
		`comment at=${c.at}`,
	);
}

// A text above `size` is cut to one block of that size.
const fit = (block: FencedBlock, k: TextKey, size: number) =>
	cutToFit(block, size, fullLine(k), countSecretMarks);

// A cached text was cleaned when the sync stored it, so it prints as stored.
// Null when the cache holds no such issue or pull request.
export async function printCached(
	db: Database,
	precinct: string,
	kind: TextKind,
	number: number,
	size = Number.POSITIVE_INFINITY,
): Promise<Block[] | null> {
	const key = { precinct, kind, number };
	const body = bodyOf(db, key);
	if (body === null) return null;
	const cached = cachedComments(db, key);
	return cleaning(async () => {
		const blocks = [
			fit(fencedBlock(kind, body), { ...key, part: "body" }, size),
		];
		let j = 0;
		let at: string | null = null;
		for (const c of cached) {
			j = c.at === at ? j + 1 : 1;
			at = c.at;
			blocks.push(
				fit(await commentBlock(c), { ...key, part: { at, j } }, size),
			);
		}
		return blocks;
	});
}

// The comments of an issue or a pull request, in the same order. An older version may
// have cleaned the kept ones, so the character layer of this version reads them again.
async function commentsOf(db: Database, key: TextKey): Promise<CommentRow[]> {
	const cached = cachedComments(db, key);
	if (key.kind === "issue" || cached.length > 0) return cached;
	return Promise.all(
		keptComments(db, key.precinct, key.number).map(async (c) => ({
			...c,
			body: await cleanCharacters(c.body),
		})),
	);
}

// The texts that a key names, null when the journal holds none.
export async function printText(
	db: Database,
	key: TextKey,
): Promise<Block[] | null> {
	const { kind, part } = key;
	const body = typeof part === "string" ? bodyOf(db, key) : null;
	const blocks: Block[] = body === null ? [] : [fencedBlock(kind, body)];
	if (part !== "body")
		await cleaning(async () => {
			const all = await commentsOf(db, key);
			const named =
				part === "all"
					? all
					: all.filter((c) => c.at === part.at).slice(part.j - 1, part.j);
			blocks.push(...(await Promise.all(named.map(commentBlock))));
		});
	return blocks.length === 0 ? null : blocks;
}

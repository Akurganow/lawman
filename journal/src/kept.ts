import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Fail, withDb } from "./db";
import {
	type History,
	isFullCommit,
	type LinkedPull,
	readHistory,
	readLinks,
} from "./history";
import type { Block } from "./input-parts";
import { hasCommand, precinctPlace } from "./launch";
import { operate } from "./operations";
import { kept } from "./schema";

// The links of a commit never change, so they are kept across role entries. A history is read
// each time: the local clone answers it fast, and a kept copy per commit would grow without end.

// the checksum of the links command file as the installation holds it, null when there is none
function checksumOf(precinct: string): string | null {
	const place = precinctPlace(precinct);
	if (!hasCommand(place, "links")) return null;
	try {
		return new Bun.CryptoHasher("sha256")
			.update(readFileSync(join(place, "links")))
			.digest("hex");
	} catch {
		return null;
	}
}

const storedAnswers = (
	precinct: string,
	checksum: string | null,
	keys: string[],
): Map<string, string> =>
	checksum === null
		? new Map()
		: withDb((db) => {
				const orm = drizzle(db);
				return new Map(
					keys.flatMap((key) => {
						const row = orm
							.select({ answer: kept.answer })
							.from(kept)
							.where(
								and(
									eq(kept.precinct, precinct),
									eq(kept.checksum, checksum),
									eq(kept.key, key),
								),
							)
							.get();
						return row === undefined ? [] : [[key, row.answer] as const];
					}),
				);
			});

// A row that exists is kept as it is, so two writers at once do no harm. A row that no
// longer passes its reader is the one case that a fresh answer replaces.
function keep(
	precinct: string,
	checksum: string | null,
	facts: [key: string, answer: string][],
	stale: Set<string> = new Set(),
): void {
	if (checksum === null || facts.length === 0) return;
	withDb((db) => {
		const orm = drizzle(db);
		for (const [key, answer] of facts) {
			const insert = orm
				.insert(kept)
				.values({ precinct, checksum, key, answer });
			if (stale.has(key))
				insert
					.onConflictDoUpdate({
						target: [kept.precinct, kept.checksum, kept.key],
						set: { answer },
					})
					.run();
			else insert.onConflictDoNothing().run();
		}
	});
}

// a kept answer passes the reader again; one that no longer does is read anew
function again<T>(read: () => T): T | null {
	try {
		return read();
	} catch (e) {
		if (e instanceof Fail) return null;
		throw e;
	}
}

// the commits asked of the links command in one call
const BATCH = 500;

const call = (args: string[]) => ({ args, author: "", reset: false });

export type HistoryReading = {
	history: History | null;
	// without an answer: what the operation printed, the not-read line or the refusal
	blocks: Block[];
};

// The history of a path at a revision, read from a command run now and kept nowhere.
export async function historyOf(
	precinct: string,
	revision: string,
	path: string,
): Promise<HistoryReading> {
	const ran = await operate(precinct, "history", call([revision, path]));
	if (ran.text === null) return { history: null, blocks: ran.blocks };
	return { history: readHistory(ran.text), blocks: [] };
}

export type LinkEntry = {
	commit: string;
	pulls: LinkedPull[];
	// from the store
	kept: boolean;
};
export type LinksReading = {
	// the asked commits that have a link, in the order asked
	entries: LinkEntry[];
	// the asked commits for which the host gave no link when asked
	empty: string[];
	// the asked commits that were not read: omitted, refused, or no command
	unread: string[];
	// without an answer: what the operation printed, the not-read line or the refusal
	blocks: Block[];
};

// The links of commits, asked in batches. Only a full commit id is a key, and only a non-empty
// link is kept, so an empty link and an omitted commit are asked again at the next call.
export async function linksOf(
	precinct: string,
	commits: string[],
): Promise<LinksReading> {
	const asked = [...new Set(commits)];
	const checksum = checksumOf(precinct);
	const stored = storedAnswers(precinct, checksum, asked.filter(isFullCommit));
	const found = new Map<string, LinkEntry>();
	for (const [commit, answer] of stored) {
		const entry = again(() => readLinks(answer, [commit]).commits[0]);
		if (entry !== undefined && entry !== null && entry.pulls.length > 0)
			found.set(commit, { ...entry, kept: true });
	}
	const missing = asked.filter((commit) => !found.has(commit));
	const stale = new Set([...stored.keys()].filter((key) => !found.has(key)));
	const reading: LinksReading = {
		entries: [],
		empty: [],
		unread: [],
		blocks: [],
	};
	const none = new Set<string>();
	// the same refusal of each batch stands once
	const refused = new Map<string, Block>();
	for (let at = 0; at < missing.length; at += BATCH) {
		const batch = missing.slice(at, at + BATCH);
		const ran = await operate(precinct, "links", call(batch));
		if (ran.text === null) {
			reading.unread.push(...batch);
			for (const b of ran.blocks) refused.set(JSON.stringify(b), b);
			continue;
		}
		const read = readLinks(ran.text, batch);
		for (const entry of read.commits)
			if (entry.pulls.length === 0) none.add(entry.commit);
			else found.set(entry.commit, { ...entry, kept: false });
		reading.unread.push(...read.unread);
		keep(
			precinct,
			checksum,
			read.commits
				.filter((e) => e.pulls.length > 0 && isFullCommit(e.commit))
				.map((e) => [e.commit, JSON.stringify({ commits: [e] })]),
			stale,
		);
	}
	reading.blocks = [...refused.values()];
	reading.empty = missing.filter((commit) => none.has(commit));
	reading.entries = asked.flatMap((commit) => found.get(commit) ?? []);
	return reading;
}

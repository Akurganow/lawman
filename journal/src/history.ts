import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fits } from "./args";
import { Fail, withDb } from "./db";
import { inputRejected, isRecord, listOf, timeOf } from "./form";
import type { Block } from "./input-parts";
import { hasCommand, precinctPlace } from "./launch";
import { operate } from "./operations";

// A full commit id is 40 hexadecimal characters, or 64 where the host's object format is wider.
const FULL_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const isFullCommit = (value: string) => FULL_COMMIT.test(value);

export type Change = {
	id: string;
	time: string;
	path: string;
	subject: string;
};
// the lines from..to, both included, that the change last wrote
export type Owner = { id: string; from: number; to: number };
export type History = {
	present: boolean;
	changes: Change[];
	owners: Owner[];
	// a value that failed its class was dropped, so the answer is not whole
	partial: boolean;
};

export type LinkedPull = {
	number: number;
	mergedAt: string;
	title: string;
	closes: number[];
};
export type Links = {
	// an empty pulls list is the host's answer that it gave no link
	commits: { commit: string; pulls: LinkedPull[] }[];
	// the asked commits that the answer omits: not read, which is not empty
	unread: string[];
	partial: boolean;
};

const rejecting = (kind: "history" | "links") => (why: string) =>
	inputRejected(kind, `${kind} input rejected: ${why}`);

function objectOf(raw: string, reject: (why: string) => Fail) {
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		throw reject("not JSON");
	}
	if (!isRecord(data)) throw reject("the input is not an object");
	return data;
}

function recordOf(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): Record<string, unknown> {
	if (!isRecord(value)) throw reject(`${what} is not an object`);
	return value;
}

function textOf(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): string {
	if (typeof value !== "string") throw reject(`${what} is not text`);
	return value;
}

// a subject or a title is one line, so a cleaning never meets a secret that spans lines
function lineOf(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): string {
	const line = textOf(value, what, reject);
	if (/[\r\n]/.test(line)) throw reject(`${what} is not one line`);
	return line;
}

function countOf(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): number {
	if (!Number.isSafeInteger(value) || (value as number) < 1)
		throw reject(`${what} is not a positive integer`);
	return value as number;
}

// Reads a `history` answer. The answer is refused when it is outside the form.
// A change or a run of lines whose value fails its class is dropped, and the answer is partial.
export function readHistory(raw: string): History {
	const reject = rejecting("history");
	const data = objectOf(raw, reject);
	if (typeof data.present !== "boolean")
		throw reject("present is not true or false");
	const changes = listOf(data.changes, "changes", reject).map((entry) => {
		const change = recordOf(entry, "a change", reject);
		return {
			id: textOf(change.id, "a change id", reject),
			time: timeOf(change.time, "a change time", reject),
			path: textOf(change.path, "a change path", reject),
			subject: lineOf(change.subject, "a change subject", reject),
		};
	});
	const owners = listOf(data.owners, "owners", reject).map((entry) => {
		const owner = recordOf(entry, "an owner", reject);
		const [from, to] = [
			countOf(owner.from, "an owner from", reject),
			countOf(owner.to, "an owner to", reject),
		];
		if (from > to) throw reject("an owner runs from a line after its end");
		return {
			id: textOf(owner.id, "an owner id", reject),
			from,
			to,
		};
	});
	if (!data.present && owners.length > 0)
		throw reject("owners is not empty although the path is not present");
	const kept = {
		changes: changes.filter((c) => isFullCommit(c.id) && fits("path", c.path)),
		owners: owners.filter((o) => isFullCommit(o.id)),
	};
	return {
		present: data.present,
		...kept,
		partial:
			kept.changes.length < changes.length ||
			kept.owners.length < owners.length,
	};
}

function readPull(entry: unknown, reject: (why: string) => Fail): LinkedPull {
	const pull = recordOf(entry, "a pull request", reject);
	return {
		number: countOf(pull.number, "a pull request number", reject),
		mergedAt: timeOf(pull.mergedAt, "a pull request mergedAt", reject),
		title: lineOf(pull.title, "a pull request title", reject),
		closes: listOf(pull.closes, "closes", reject).map((n) =>
			countOf(n, "a closed issue number", reject),
		),
	};
}

// Reads a `links` answer to a call that asked for `asked`. The answer is refused when it is
// outside the form or answers a commit that was not asked. An entry whose commit fails the
// revision class is dropped and the answer is partial. An asked commit without an entry is unread.
export function readLinks(raw: string, asked: string[]): Links {
	const reject = rejecting("links");
	const data = objectOf(raw, reject);
	const entries = listOf(data.commits, "commits", reject).map((entry) => {
		const item = recordOf(entry, "an entry of commits", reject);
		return {
			commit: textOf(item.commit, "a commit", reject),
			pulls: listOf(item.pulls, "pulls", reject).map((p) =>
				readPull(p, reject),
			),
		};
	});
	const commits = entries.filter((e) => fits("revision", e.commit));
	const seen = new Set<string>();
	for (const { commit } of commits) {
		if (!asked.includes(commit))
			throw reject("commits holds a commit that was not asked");
		if (seen.has(commit)) throw reject("commits holds a commit twice");
		seen.add(commit);
	}
	return {
		commits,
		unread: [...new Set(asked)].filter((commit) => !seen.has(commit)),
		partial: commits.length < entries.length,
	};
}

// ---- kept facts ----

type Kind = "history" | "links";

// the checksum of the command file as the installation holds it, null when there is none
function checksumOf(precinct: string, kind: Kind): string | null {
	const place = precinctPlace(precinct);
	if (!hasCommand(place, kind)) return null;
	try {
		return new Bun.CryptoHasher("sha256")
			.update(readFileSync(join(place, kind)))
			.digest("hex");
	} catch {
		return null;
	}
}

const kept = (
	precinct: string,
	checksum: string | null,
	kind: Kind,
	keys: string[],
): Map<string, string> =>
	checksum === null
		? new Map()
		: withDb(
				(db) =>
					new Map(
						keys.flatMap((key) => {
							const row = db
								.query(
									"SELECT answer FROM kept WHERE precinct = ? AND checksum = ? AND kind = ? AND key = ?",
								)
								.get(precinct, checksum, kind, key) as {
								answer: string;
							} | null;
							return row === null ? [] : [[key, row.answer] as const];
						}),
					),
			);

// A row that exists is kept as it is, so two writers at once do no harm.
function keep(
	precinct: string,
	checksum: string | null,
	kind: Kind,
	facts: [key: string, answer: string][],
): void {
	if (checksum === null || facts.length === 0) return;
	withDb((db) => {
		for (const [key, answer] of facts)
			db.run(
				"INSERT OR IGNORE INTO kept (precinct, checksum, kind, key, answer) VALUES (?, ?, ?, ?, ?)",
				[precinct, checksum, kind, key, answer],
			);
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

const call = (args: string[]) => ({ args, author: "", reset: false });

export type HistoryReading = {
	history: History | null;
	// kept: from the store, read: from a command run now
	from: "kept" | "read" | null;
	// without an answer: what the operation printed, the not-read line or the refusal
	blocks: Block[];
};

// The history of a path at a revision. Only a full commit id is a key, and only a whole
// answer is kept, so any other revision and a partial answer are read each time.
export async function historyOf(
	precinct: string,
	revision: string,
	path: string,
): Promise<HistoryReading> {
	const checksum = checksumOf(precinct, "history");
	const key = isFullCommit(revision) ? `${revision} ${path}` : null;
	const stored =
		key === null
			? undefined
			: kept(precinct, checksum, "history", [key]).get(key);
	const known = stored === undefined ? null : again(() => readHistory(stored));
	if (known !== null) return { history: known, from: "kept", blocks: [] };
	const ran = await operate(precinct, "history", call([revision, path]));
	if (ran.text === null)
		return { history: null, from: null, blocks: ran.blocks };
	const history = readHistory(ran.text);
	if (key !== null && !history.partial)
		keep(precinct, checksum, "history", [[key, ran.text]]);
	return { history, from: "read", blocks: [] };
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
	// a value was dropped from the answer of this run
	partial: boolean;
	// without an answer: what the operation printed, the not-read line or the refusal
	blocks: Block[];
};

// The links of commits. Only a full commit id is a key, and only a non-empty link is kept,
// so an empty link and an omitted commit are asked again at the next call.
export async function linksOf(
	precinct: string,
	commits: string[],
): Promise<LinksReading> {
	const asked = [...new Set(commits)];
	const checksum = checksumOf(precinct, "links");
	const stored = kept(precinct, checksum, "links", asked.filter(isFullCommit));
	const found = new Map<string, LinkEntry>();
	for (const [commit, answer] of stored) {
		const entry = again(() => readLinks(answer, [commit]).commits[0]);
		if (entry !== undefined && entry !== null && entry.pulls.length > 0)
			found.set(commit, { ...entry, kept: true });
	}
	const missing = asked.filter((commit) => !found.has(commit));
	const reading: LinksReading = {
		entries: [],
		empty: [],
		unread: [],
		partial: false,
		blocks: [],
	};
	if (missing.length > 0) {
		const ran = await operate(precinct, "links", call(missing));
		if (ran.text === null) {
			reading.unread = missing;
			reading.blocks = ran.blocks;
		} else {
			const read = readLinks(ran.text, missing);
			const none = new Set<string>();
			for (const entry of read.commits)
				if (entry.pulls.length === 0) none.add(entry.commit);
				else found.set(entry.commit, { ...entry, kept: false });
			reading.empty = missing.filter((commit) => none.has(commit));
			reading.unread = read.unread;
			reading.partial = read.partial;
			keep(
				precinct,
				checksum,
				"links",
				read.commits
					.filter((e) => e.pulls.length > 0 && isFullCommit(e.commit))
					.map((e) => [e.commit, JSON.stringify({ commits: [e] })]),
			);
		}
	}
	reading.entries = asked.flatMap((commit) => found.get(commit) ?? []);
	return reading;
}

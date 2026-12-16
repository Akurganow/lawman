import { fits } from "./args";
import type { Fail } from "./db";
import { inputRejected, isRecord, listOf, timeOf } from "./form";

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
		closes: [
			...new Set(
				listOf(pull.closes, "closes", reject).map((n) =>
					countOf(n, "a closed issue number", reject),
				),
			),
		],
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
		const pulls = listOf(item.pulls, "pulls", reject).map((p) =>
			readPull(p, reject),
		);
		return {
			commit: textOf(item.commit, "a commit", reject),
			// a pull request that the host lists twice stands once
			pulls: pulls.filter(
				(p, i) => pulls.findIndex((q) => q.number === p.number) === i,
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

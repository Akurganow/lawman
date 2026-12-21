import type { Database } from "bun:sqlite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { comments, issues, pulls } from "./schema";

// The address that opens an issue or a pull request, as the host reports it. A value that
// is no plain address is no link: only http and https, no credentials, a length that a
// host's own address fits in, and the form the URL parser serializes. The last check drops
// every space, line break, control, non-ASCII and other character the parser would escape.
const LINK_MAX = 500;

export function linkOrNull(v: unknown): string | null {
	if (typeof v !== "string" || v.length > LINK_MAX) return null;
	try {
		const u = new URL(v);
		const plain = u.protocol === "http:" || u.protocol === "https:";
		return plain && u.username === "" && u.password === "" && u.href === v
			? v
			: null;
	} catch {
		return null;
	}
}

export type Subject = "issue" | "pull" | "spec";

// The one place that finds the address of a subject in the cache, for an alarm and for a role's input.
// It is null when the cache has none.
export function urlOf(
	db: Database,
	precinct: string,
	subject: Subject,
	number: number,
): string | null {
	const orm = drizzle(db);
	const inPulls = and(eq(pulls.precinct, precinct), eq(pulls.number, number));
	const urls = {
		issue: () =>
			orm
				.select({ url: issues.url })
				.from(issues)
				.where(and(eq(issues.precinct, precinct), eq(issues.issue, number)))
				.get(),
		pull: () => orm.select({ url: pulls.url }).from(pulls).where(inPulls).get(),
		// the newest spec comment of a pull request
		spec: () =>
			orm
				.select({ url: comments.url })
				.from(pulls)
				.innerJoin(
					comments,
					and(
						eq(comments.precinct, pulls.precinct),
						eq(comments.kind, "pull"),
						eq(comments.number, pulls.number),
						eq(comments.id, pulls.spec_id),
					),
				)
				.where(inPulls)
				.get(),
	};
	return urls[subject]()?.url ?? null;
}

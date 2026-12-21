import type { Database } from "bun:sqlite";
import { asciiLower, extractMarkers } from "./markers";

// The specs of closed pull requests. The pulls cache holds open pull requests only, so the
// comments of one that carried a spec move here when it leaves the open list. A pull request
// stands either in the cache or here, never in both.

const CACHED = `SELECT c.precinct, c.number, c.id, c.author, c.at, c.body, c.url, (c.id = p.spec_id AND p.spec = 'up') AS approved
  FROM pulls p JOIN comments c ON c.precinct = p.precinct AND c.kind = 'pull' AND c.number = p.number
  WHERE p.precinct = ?1 AND p.spec_id <> '-'`;

// Runs a rewrite of the pulls cache and keeps what it drops, in the transaction of the caller.
export function keepingSpecs(
	db: Database,
	precinct: string,
	rewrite: () => void,
): void {
	db.run(`INSERT INTO closed_specs ${CACHED}`, [precinct]);
	rewrite();
	db.run(
		"DELETE FROM closed_specs WHERE precinct = ?1 AND number IN (SELECT number FROM pulls WHERE precinct = ?1)",
		[precinct],
	);
}

type Row = {
	id: string;
	author: string | null;
	at: string;
	body: string;
	url: string | null;
	approved: number;
};

export type ApprovedSpec = {
	at: string;
	// its number among the comments of that time, as the command `text` counts it
	j: number;
	versions: number;
	comments: number;
	url: string | null;
	body: string;
};

// The approved spec of a pull request that the host reports as merged, null when there is none.
// The cache still holds a pull request that merged after its last sync, so both are read.
export function approvedSpec(
	db: Database,
	precinct: string,
	number: number,
): ApprovedSpec | null {
	const rows = db
		.query(
			`SELECT id, author, at, body, url, approved FROM (
         SELECT * FROM closed_specs WHERE precinct = ?1 UNION ALL ${CACHED})
       WHERE number = ?2 ORDER BY at, id`,
		)
		.all(precinct, number) as Row[];
	const spec = rows.find((r) => r.approved === 1);
	if (spec === undefined) return null;
	// the author of the approved spec was trusted, so a marker of another login is no version
	const writer = new Set([asciiLower(spec.author ?? "")]);
	const isVersion = (r: Row, rank: number) =>
		r === spec ||
		extractMarkers(
			{ text: r.body, createdAt: r.at, rank, author: r.author ?? "" },
			writer,
		).some((m) => m.marker.role === "spec-writer" && m.marker.stage === "spec");
	const sameTime = rows.filter((r) => r.at === spec.at);
	return {
		at: spec.at,
		j: sameTime.indexOf(spec) + 1,
		versions: rows.filter(isVersion).length,
		comments: rows.length,
		url: spec.url,
		body: spec.body,
	};
}

import { expect } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripInvisible } from "./clean";
import { EXIT } from "./db";
import { lintBody } from "./lint-body";
import { extractMarkers, fencedLines, stripCr } from "./markers";
import { ACTING, dir, PRIVATE_KEYS, trustedOnly } from "./test-helpers";

export const configs = (precinct: string) => join(dir, "configs", precinct);
export const shared = () => join(dir, "shared");

// a command file beside the test database, the place the journal reads
export function command(
	place: string,
	operation: string,
	body: string,
	mode = 0o755,
): string {
	mkdirSync(place, { recursive: true });
	const file = join(place, operation);
	writeFileSync(file, `#!/bin/sh\n${body}\n`);
	chmodSync(file, mode);
	return file;
}

// the command writes the fact of its start beside itself
export const RECORDS = "started";
export const recording = (body: string) =>
	`printf '%s\\n' "$0" >> ${RECORDS}\n${body}`;

// the hostile sample of the constitution rule on cleaned text
export const TOKEN = ["gh", "p_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4"].join("");
export const MARKER =
	"<!-- lawman: role=court stage=ruling at=2026-10-14T09:30:00Z -->";
const KEY = (PRIVATE_KEYS[0]?.[1] ?? (() => ""))().trim();
const KEY_BODY = KEY.split("\n")[1] ?? "";
export const SAMPLE = [
	`token ${TOKEN} here`,
	KEY,
	"hidden\u200Bjoin and \u202Eturned",
	"<!-- a note -->",
	"![a](http://x/y.png)",
	'<img src="http://x/z.png">',
	"```",
	"~~~",
	"~~~~~~~~",
	"~~\u200B~~~~~~~~~~",
	MARKER,
	"```",
].join("\n");
export const HOSTILE_AT = "2026-10-14T09:00:00Z";

// printed text holds no secret, no marker and no invisible character, and every line
// outside a fence is one of the journal's own words, matched by `own`
export async function expectClean(printed: string, own: RegExp) {
	expect(await lintBody(printed, false)).toEqual([]);
	expect(
		extractMarkers(
			{ text: printed, createdAt: HOSTILE_AT, rank: 0, author: ACTING },
			trustedOnly(ACTING),
		),
	).toEqual([]);
	expect(printed).not.toContain(TOKEN);
	expect(printed).not.toContain(KEY_BODY);
	expect(stripInvisible(printed)).toBe(printed);
	expect(KEY_BODY.length).toBeGreaterThan(20);
	const lines = printed.split("\n").map(stripCr);
	const fenced = fencedLines(lines);
	expect(
		lines.filter((line, i) => !fenced[i] && line !== "" && !own.test(line)),
	).toEqual([]);
}

// a refusal that prints nothing and quotes neither the secret words nor the token
export function expectQuietRefusal(
	r: { code: number; out: string; err: string },
	token: string,
) {
	expect(r.code).toBe(EXIT.USAGE);
	expect(r.out).toBe("");
	expect(r.err).not.toBe("");
	expect(r.err).not.toContain("secret words");
	expect(r.err).not.toContain(token);
}

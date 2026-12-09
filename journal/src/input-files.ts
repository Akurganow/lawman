import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fits } from "./args";
import { EXIT, Fail } from "./db";
import type { Taken } from "./dispatch";
import { DEFAULT_INPUT_CHARS } from "./input-parts";
import { commandFolder } from "./launch";
import { configValue } from "./law-sync";
import { asciiLower } from "./markers";

export const REFERENCES = join("lawman", "skills", "lawman-law", "references");

export function readText(path: string): string | null {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

export const readConfig = () => readText(join(commandFolder(), "config.yaml"));
export const languageLine = (config: string | null) =>
	`language=${configValue(config ?? "", "user_language") ?? "en"}`;
export const treeLine = (tick: number) =>
	`tree=${join(commandFolder(), "runs", String(tick), "tree")}`;

// the whole token <precinct>=<login>,<login> in the line of the key; an absent key holds no exclusions
export function excludedAuthors(
	config: string | null,
	precinct: string,
): Set<string> {
	const line = configValue(config ?? "", "excluded_authors") ?? "";
	const token = line.split(/\s+/).find((t) => t.startsWith(`${precinct}=`));
	const logins = token?.slice(precinct.length + 1) ?? "";
	return new Set(logins.split(",").filter(Boolean).map(asciiLower));
}

// the acting login and the logins of trusted_authors; an absent key and the value `none` name none
export function trustedAuthors(
	config: string | null,
	login: string,
): Set<string> {
	const lower = (l: string) => asciiLower(l.trim());
	const listed = (configValue(config ?? "", "trusted_authors") ?? "")
		.split(",")
		.map(lower)
		.filter((l) => l !== "none");
	return new Set([lower(login), ...listed].filter((l) => l !== ""));
}

// read only when there is something to print, so a bad value never touches an idle check
export function inputChars(config: string | null): number {
	const value = configValue(config ?? "", "input_chars");
	if (value === undefined) return DEFAULT_INPUT_CHARS;
	if (!fits("number", value))
		throw new Fail(
			EXIT.USAGE,
			`invalid input_chars in config.yaml: ${JSON.stringify(value)}`,
		);
	return Number(value);
}

export const orderLine = (o: Taken) =>
	`order ${o.id} ${o.precinct} ${o.repo} ${o.department ?? "-"} ${o.issue ?? "-"}`;

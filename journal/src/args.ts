import { EXIT, Fail, out } from "./db";

const PATTERNS = {
	precinct: /^[a-z][a-z0-9-]*$/,
	role: /^[a-z][a-z0-9-]*$/,
	department: /^[a-z][a-z0-9-]*$/,
	repo: /^(?!(?:.*\/)?\.{1,2}(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+$/,
	login: /^[A-Za-z0-9_][A-Za-z0-9._-]*(\[bot\])?$/,
	revision: /^(?!-)[A-Za-z0-9._/:+-]+$/,
	path: /^(?![/-]|\.$)(?!(?:.*\/)?\.\.(?:\/|$))[A-Za-z0-9._/-]+$/,
	number: /^[1-9][0-9]*$/,
	precedent: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
	outcome: /^[a-z][a-z0-9-]*$/,
};

export const fits = (kind: keyof typeof PATTERNS, value: string) =>
	PATTERNS[kind].test(value);

export function check(kind: keyof typeof PATTERNS, value: string): string {
	if (!fits(kind, value)) {
		throw new Fail(EXIT.USAGE, `invalid ${kind}: ${JSON.stringify(value)}`);
	}
	return value;
}

export const REVISION = PATTERNS.revision;

// a local file or another scheme never reaches a command
export function checkLink(value: string): string {
	const scheme = URL.parse(value)?.protocol;
	if (/[\s\p{Cc}]/u.test(value) || (scheme !== "https:" && scheme !== "http:"))
		throw new Fail(EXIT.USAGE, `invalid link: ${JSON.stringify(value)}`);
	return value;
}

export function usage(text: string): Fail {
	return new Fail(EXIT.USAGE, `usage: journal ${text}`);
}

// the number of `--part <k>`: 1 when the option is absent, a usage error when it is no count from 1
export function parsePart(
	given: string | undefined,
	usageText: string,
): number {
	if (given === undefined) return 1;
	if (!fits("number", given) || !Number.isSafeInteger(Number(given)))
		throw usage(usageText);
	return Number(given);
}

export const partOutOfRange = (k: number, parts: number) =>
	new Fail(
		EXIT.USAGE,
		`part ${k} is out of range; there ${parts === 1 ? "is 1 part" : `are ${parts} parts`}`,
	);

// prints part k of the parts, or fails when there is no such part
export function printPart(parts: string[], k: number): number {
	const part = parts[k - 1];
	if (part === undefined) throw partOutOfRange(k, parts.length);
	out(part);
	return EXIT.OK;
}

type Parsed<P extends 0 | 1, N extends string, O extends string> = {
	pos: P extends 1 ? [string] : [];
	opt: Record<N, string> & Partial<Record<O, string>>;
};

export function parseArgs<
	P extends 0 | 1,
	N extends string,
	O extends string = never,
>(
	args: string[],
	positional: P,
	names: N[],
	text: string,
	optional: O[] = [],
): Parsed<P, N, O> {
	const pos = args.slice(0, positional);
	const rest = args.slice(positional);
	const opt: Record<string, string> = {};
	const allowed: string[] = [...names, ...optional];
	if (
		pos.length < positional ||
		rest.length % 2 !== 0 ||
		rest.length > allowed.length * 2
	)
		throw usage(text);
	for (let i = 0; i < rest.length; i += 2) {
		const flag = rest[i];
		const value = rest[i + 1];
		if (flag === undefined || value === undefined) throw usage(text);
		const name = flag.slice(2);
		if (!flag.startsWith("--") || !allowed.includes(name) || name in opt)
			throw usage(text);
		opt[name] = value;
	}
	if (names.some((name) => !(name in opt))) throw usage(text);
	return { pos, opt } as Parsed<P, N, O>;
}

export function pick<T>(
	table: Record<string, T>,
	key: string | undefined,
): T | undefined {
	return key !== undefined && Object.hasOwn(table, key)
		? table[key]
		: undefined;
}

export function subcommand<T>(
	table: Record<string, T>,
	args: string[],
	text: string,
): { run: T; rest: string[] } {
	const [name, ...rest] = args;
	const run = pick(table, name);
	if (run === undefined) throw usage(text);
	return { run, rest };
}

export function count(value: string, label: string, min: number): number {
	const n = Number(value);
	if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min) {
		throw new Fail(EXIT.USAGE, `invalid ${label}: ${JSON.stringify(value)}`);
	}
	return n;
}

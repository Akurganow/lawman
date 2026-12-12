import { beforeEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
} from "node:fs";
import { join } from "node:path";
import type { Result } from "./inproc";
import {
	CONFIG,
	configOf,
	flags,
	LAW_COMMIT,
	lay,
	leftovers,
	noDatabase,
	OLD_BINARY,
	OLD_COMMIT,
	type Runner,
	shasum,
	snapshot,
	TAG,
	TYPESAFE_ENV,
} from "./law-sync-test-fixture";
import { BASE, dir, tempDb } from "./test-helpers";

const SYNCED = `synced ${TAG}\n`;
const EXECUTABLE = 0o111;
const READ_ONLY = 0o555;
const NO_ACCESS = 0o000;
const OWNER_ONLY = 0o600;
const GROUP_WRITABLE = 0o664;
const ALL_WRITABLE = 0o755;
const PERMISSION_BITS = 0o777;
const NINE_ROLE_JOBS =
	"jobs: patrol=1 response-unit=2 investigation=1 prosecutor=1 defender=1 court=1 clerk=3 spec-writer=1 executor=1";
const alarmLine = (law: string, config: string) =>
	`ALARM contract-changed installation constitution contract ${law}, precincts at ${config}, run the assembly to amend\n`;

// Runs through the compiled binary too: the swap of a real executable.
export function defineRename(runner: Runner): void {
	tempDb();
	test("renames itself over bin/journal and records the release", () => {
		const root = join(dir, "installation");
		lay(root);
		const exe = runner.exe(root, "tick1");
		const bytes = readFileSync(exe);
		const sum = shasum(exe);
		expect(runner.run(flags(root), exe)).toEqual({
			code: 0,
			out: SYNCED,
			err: "",
		});
		expect(existsSync(exe)).toBe(false);
		const bin = join(root, "bin", "journal");
		expect(statSync(bin).mode & EXECUTABLE).not.toBe(0);
		expect(Buffer.compare(readFileSync(bin), bytes)).toBe(0);
		expect(configOf(root)).toContain(`law_commit: ${LAW_COMMIT}\n`);
		expect(configOf(root)).toContain(`release_tag: ${TAG}\n`);
		expect(configOf(root)).toContain(`journal_sha256: ${sum}\n`);
		expect(noDatabase(root)).toEqual([]);
		expect(existsSync(join(dir, "journal.sqlite"))).toBe(false);
	});
}

// Runs through the compiled binary only: an in-process Bun.spawnSync keeps the PATH of the
// process start, so only a real child process sees the empty PATH.
export function defineLocalOnly(runner: Runner): void {
	tempDb();
	test("syncs with a PATH that holds neither git nor gh", () => {
		const root = join(dir, "installation");
		lay(root);
		const empty = join(dir, "empty");
		mkdirSync(empty);
		const exe = runner.exe(root, "tick1");
		expect(runner.run(flags(root), exe, empty)).toEqual({
			code: 0,
			out: SYNCED,
			err: "",
		});
	});
}

export function defineCases(runner: Runner): void {
	tempDb();
	let root = "";
	beforeEach(() => {
		root = join(dir, "installation");
	});
	const bin = () => join(root, "bin", "journal");
	const config = () => join(root, "config.yaml");
	const sync = (exe: string, args = flags(root)): Result =>
		runner.run(args, exe);
	const synced = (name: string) => {
		const result = sync(runner.exe(root, name));
		expect(result).toMatchObject({ code: 0, err: "" });
		return result;
	};
	const syncedSum = () => {
		const exe = runner.exe(root, "tick1");
		const sum = shasum(exe);
		sync(exe);
		return sum;
	};
	const unchanged = (exe: string, args: string[], code?: number) => {
		const before = snapshot(root);
		const result = sync(exe, args);
		if (code === undefined) expect(result.code).not.toBe(0);
		else expect(result.code).toBe(code);
		expect(result.out).toBe("");
		expect(snapshot(root)).toEqual(before);
		return result;
	};

	describe("success", () => {
		test("a second run from a fresh copy leaves the same bytes and lines", () => {
			lay(root);
			const first = synced("tick1");
			const config1 = configOf(root);
			const binary1 = readFileSync(bin());
			const second = synced("tick2");
			expect(second).toEqual(first);
			expect(configOf(root)).toBe(config1);
			expect(Buffer.compare(readFileSync(bin()), binary1)).toBe(0);
		});
	});

	describe("config rewrite", () => {
		test("keeps unknown lines, comments and order, and appends what is absent", () => {
			lay(root);
			const sum = syncedSum();
			expect(configOf(root)).toBe(
				`${CONFIG.replace(OLD_COMMIT, LAW_COMMIT)}release_tag: ${TAG}\njournal_sha256: ${sum}\ntypesafe_key: ${TYPESAFE_ENV}\namended_law_commit: ${OLD_COMMIT}\ndismissals_since: ${BASE}\nprogress_checks: 3\n`,
			);
		});

		test("replaces present keys in place and never overwrites a present default", () => {
			const text = `release_tag: v0.1.0\nlaw_commit: ${OLD_COMMIT}\ntypesafe_key: the keychain\njournal_sha256: 0\namended_law_commit: ${"a".repeat(40)}\ndismissals_since: 2026-01-01T00:00:00Z\njobs: clerk=2\nprogress_checks: 5\n`;
			lay(root, { config: text });
			const sum = syncedSum();
			expect(configOf(root)).toBe(
				`release_tag: ${TAG}\nlaw_commit: ${LAW_COMMIT}\ntypesafe_key: the keychain\njournal_sha256: ${sum}\namended_law_commit: ${"a".repeat(40)}\ndismissals_since: 2026-01-01T00:00:00Z\njobs: clerk=2\nprogress_checks: 5\n`,
			);
		});

		test.each([
			[
				"deletes the jobs line an earlier law-sync filled",
				NINE_ROLE_JOBS,
				false,
			],
			[
				"deletes that line with oversight too",
				`${NINE_ROLE_JOBS} oversight=1`,
				false,
			],
			[
				"keeps a jobs line that differs from it",
				NINE_ROLE_JOBS.replace("clerk=3", "clerk=2"),
				true,
			],
		])("%s", (_, line, kept) => {
			lay(root, {
				config: `law_commit: ${OLD_COMMIT}\n${line}\nacting_login: x\n`,
			});
			synced("tick1");
			expect(configOf(root).includes(`${line}\n`)).toBe(kept);
		});

		test("renames trusted_login and earlier_logins in place", () => {
			lay(root, {
				config: `law_commit: ${OLD_COMMIT}\ntrusted_login: a\nearlier_logins: b, c\n`,
			});
			synced("tick1");
			expect(configOf(root)).toStartWith(
				`law_commit: ${LAW_COMMIT}\nacting_login: a\ntrusted_authors: b, c\n`,
			);
		});

		test("keeps an old line beside a present new key", () => {
			const both = `law_commit: ${OLD_COMMIT}\nacting_login: a\ntrusted_login: z\n`;
			lay(root, { config: both });
			synced("tick1");
			expect(configOf(root)).toStartWith(
				`law_commit: ${LAW_COMMIT}\nacting_login: a\ntrusted_login: z\n`,
			);
		});

		test("starts the appended lines on a new line when the file has no final newline", () => {
			lay(root, { config: `law_commit: ${OLD_COMMIT}` });
			synced("tick1");
			expect(configOf(root)).toMatch(
				new RegExp(`^law_commit: ${LAW_COMMIT}\\nrelease_tag: `),
			);
		});

		test("keeps the file mode of the old config", () => {
			lay(root);
			// a mode with a bit that a usual umask strips, so a plain write would not keep it
			chmodSync(config(), GROUP_WRITABLE);
			synced("tick1");
			expect(statSync(config()).mode & PERMISSION_BITS).toBe(GROUP_WRITABLE);
		});
	});

	describe("defaults", () => {
		test.each([
			["typesafe: no", "none"],
			["acting_login: x", "none"],
		])("%s gives typesafe_key %s", (line, value) => {
			lay(root, { config: `law_commit: ${OLD_COMMIT}\n${line}\n` });
			synced("tick1");
			expect(configOf(root)).toContain(`typesafe_key: ${value}\n`);
		});
	});

	describe("contract", () => {
		test("a different value prints the alarm first and keeps the value", () => {
			lay(root, {
				config: CONFIG.replace("contract_version: 4", "contract_version: 3"),
			});
			expect(synced("tick1").out).toBe(`${alarmLine("4", "3")}${SYNCED}`);
			expect(configOf(root)).toContain("contract_version: 3\n");
		});

		test("an absent key prints the alarm with none, is not written and repeats", () => {
			lay(root, { config: CONFIG.replace("contract_version: 4\n", "") });
			const expected = `${alarmLine("4", "none")}${SYNCED}`;
			expect(synced("tick1").out).toBe(expected);
			expect(configOf(root)).not.toContain("contract_version");
			expect(synced("tick2").out).toBe(expected);
			expect(configOf(root)).not.toContain("contract_version");
		});
	});

	describe("write failure", () => {
		test.each([".", "bin"])(
			"with %s read-only, keeps the old binary and the old config, and a rerun completes",
			(folder) => {
				lay(root);
				const exe = runner.exe(root, "tick1");
				const before = configOf(root);
				const locked = join(root, folder);
				chmodSync(locked, READ_ONLY);
				let result: Result;
				try {
					result = sync(exe);
				} finally {
					chmodSync(locked, ALL_WRITABLE);
				}
				expect(result.code).not.toBe(0);
				expect(result.out).toBe("");
				expect(readFileSync(bin(), "utf8")).toBe(OLD_BINARY);
				expect(existsSync(exe)).toBe(true);
				expect(configOf(root)).toBe(before);
				expect(leftovers(root)).toEqual([]);
				expect(synced("tick2").out).toBe(SYNCED);
				expect(configOf(root)).toContain(`law_commit: ${LAW_COMMIT}\n`);
			},
		);
	});

	describe("usage and validation", () => {
		const bad = (name: string, args: (full: string[]) => string[]) =>
			test(name, () => {
				lay(root);
				const result = unchanged(
					runner.exe(root, "tick1"),
					args(flags(root)),
					1,
				);
				expect(result.err).toContain("usage:");
			});
		for (const flag of ["--tag", "--commit", "--installation"])
			bad(`a missing ${flag} exits 1`, (full) => {
				const at = full.indexOf(flag);
				return full.filter((_, i) => i !== at && i !== at + 1);
			});
		bad("a repeated --tag exits 1", (full) => [...full, ...full.slice(0, 2)]);
		bad("an unknown flag exits 1", (full) => [...full, "--force", "x"]);
		bad("a flag without a value exits 1", (full) => full.slice(0, -1));

		test.each([
			["upper-case hex", "A".repeat(40)],
			["39 digits", "a".repeat(39)],
			["41 digits", "a".repeat(41)],
			["a trailing newline", `${"a".repeat(40)}\n`],
			["non-hex letters", "g".repeat(40)],
		])("a --commit with %s exits 1", (_, commit) => {
			lay(root);
			const args = flags(root);
			args[3] = commit;
			unchanged(runner.exe(root, "tick1"), args, 1);
		});

		test.each([
			["empty", ""],
			["a space", "v1 0"],
			["a semicolon", "v1;0"],
			["a dollar sign", "v1$0"],
			["a parenthesis", "v1(0"],
			["a newline", "v1\n0"],
		])("a --tag that is %s exits 1", (_, tag) => {
			lay(root);
			const args = flags(root);
			args[1] = tag;
			unchanged(runner.exe(root, "tick1"), args, 1);
		});

		test("an absent law_commit exits 1 and changes nothing", () => {
			lay(root, { config: "acting_login: x\n" });
			const result = unchanged(runner.exe(root, "tick1"), flags(root), 1);
			expect(result.err).toContain("law_commit");
		});

		test.each([
			["config.yaml", "config.yaml"],
			["law file", "lawman/skills/lawman-law/references/constitution.md"],
		])("an unreadable %s exits non-zero and changes nothing", (_, relative) => {
			lay(root);
			const file = join(root, relative);
			chmodSync(file, NO_ACCESS);
			try {
				unchanged(runner.exe(root, "tick1"), flags(root));
			} finally {
				chmodSync(file, OWNER_ONLY);
			}
		});

		test("a constitution frontmatter without a contract_version exits 1", () => {
			lay(root, { contract: "" });
			const result = unchanged(runner.exe(root, "tick1"), flags(root), 1);
			expect(result.err).toContain("contract_version");
		});

		test("a missing config.yaml exits non-zero and changes nothing", () => {
			lay(root, { config: null });
			unchanged(runner.exe(root, "tick1"), flags(root));
			expect(readFileSync(bin(), "utf8")).toBe(OLD_BINARY);
		});
	});
}

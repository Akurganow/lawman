import { createHash, randomUUID } from "node:crypto";
import {
	chmodSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, usage } from "./args";
import { EXIT, Fail, now, out } from "./db";
import { PROGRESS_CHECKS } from "./settings";

const USAGE = "law-sync --tag <tag> --commit <commit> --installation <folder>";
const TAG = /^[A-Za-z0-9._-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const CONSTITUTION = join(
	"lawman",
	"skills",
	"lawman-law",
	"references",
	"constitution.md",
);
const EXECUTABLE_MODE = 0o755;
const PERMISSION_BITS = 0o777;
const TYPESAFE_ENVIRONMENT = "environment variable TYPESAFE_API_KEY";
const ABSENT = "none";

type Options = { tag: string; commit: string; installation: string };
type Release = { tag: string; commit: string; sum: string };
type Default = [key: string, value: (config: string) => string];

const lineOf = (key: string) => new RegExp(`^${key}:[ \\t]*(.*)$`, "m");

export function configValue(text: string, key: string): string | undefined {
	return text.match(lineOf(key))?.[1]?.trim() || undefined;
}

// The shipped defaults, in the order the config receives them.
// A later release adds its own keys here. The values read the config before the rewrite.
const DEFAULTS: Default[] = [
	[
		"typesafe_key",
		(config) =>
			configValue(config, "typesafe") === "yes" ? TYPESAFE_ENVIRONMENT : ABSENT,
	],
	["amended_law_commit", (config) => configValue(config, "law_commit") ?? ""],
	["dismissals_since", () => now()],
	["progress_checks", () => String(PROGRESS_CHECKS)],
];

// Keys renamed by a release. A line moves to the new name unless the new name already has a line.
const RENAMED: [string, string][] = [
	["trusted_login", "acting_login"],
	["earlier_logins", "trusted_authors"],
];

// The jobs line that law-sync of earlier releases filled as a default, before and after the role oversight.
// law-sync wrote it, not the user, so it goes and the shipped defaults act. Any other jobs line stays.
const FILLED_JOBS_NINE =
	"jobs: patrol=1 response-unit=2 investigation=1 prosecutor=1 defender=1 court=1 clerk=3 spec-writer=1 executor=1";
const FILLED_JOBS = [FILLED_JOBS_NINE, `${FILLED_JOBS_NINE} oversight=1`];

function rewriteConfig(config: string, release: Release): string {
	let next = config
		.split("\n")
		.filter((line) => !FILLED_JOBS.includes(line))
		.join("\n");
	for (const [from, to] of RENAMED)
		if (!lineOf(to).test(next))
			next = next.replace(lineOf(from), (_, value) => `${to}: ${value}`);
	const appended: string[] = [];
	const keyed: [string, string][] = [
		["law_commit", release.commit],
		["release_tag", release.tag],
		["journal_sha256", release.sum],
	];
	for (const [key, value] of keyed)
		if (lineOf(key).test(next))
			next = next.replace(lineOf(key), () => `${key}: ${value}`);
		else appended.push(`${key}: ${value}`);
	for (const [key, value] of DEFAULTS)
		if (!lineOf(key).test(next)) appended.push(`${key}: ${value(config)}`);
	const gap = next === "" || next.endsWith("\n") ? "" : "\n";
	return `${next}${appended.length === 0 ? "" : gap}${appended.map((line) => `${line}\n`).join("")}`;
}

function contractVersion(installation: string): string {
	const text = readFileSync(join(installation, CONSTITUTION), "utf8");
	const version = configValue(
		text.match(FRONTMATTER)?.[1] ?? "",
		"contract_version",
	);
	if (version === undefined)
		throw new Fail(
			EXIT.USAGE,
			"constitution.md has no contract_version in its frontmatter",
		);
	return version;
}

const contractAlarm = (law: string, config: string | undefined) =>
	law === config
		? []
		: [
				`ALARM contract-changed installation constitution contract ${law}, precincts at ${config ?? ABSENT}, run the assembly to amend`,
			];

// A failure before the swap leaves the binary and the config of the installation as they were.
// The config lands last, because its law_commit records that the sync is done.
// A failed move of the binary leaves the old binary and the old config.
// A failed move of the config leaves the new binary on the old config. The next law-update repeats the sync.
// law-update can run on that pair: it reads only law_commit and release_repo.
function sync(opt: Options, execPath: string): string[] {
	const root = resolve(opt.installation);
	const configPath = join(root, "config.yaml");
	const config = readFileSync(configPath, "utf8");
	if (configValue(config, "law_commit") === undefined)
		throw new Fail(EXIT.USAGE, "config.yaml has no law_commit value");
	const law = contractVersion(root);
	const sum = createHash("sha256").update(readFileSync(execPath)).digest("hex");
	const next = rewriteConfig(config, { tag: opt.tag, commit: opt.commit, sum });
	const mode = statSync(configPath).mode & PERMISSION_BITS;
	const temp = `${configPath}.${process.pid}.${randomUUID()}`;
	try {
		writeFileSync(temp, next, { mode });
		chmodSync(temp, mode);
		chmodSync(execPath, EXECUTABLE_MODE);
		renameSync(execPath, join(root, "bin", "journal"));
		renameSync(temp, configPath);
	} catch (e) {
		rmSync(temp, { force: true });
		throw e;
	}
	return [
		...contractAlarm(law, configValue(config, "contract_version")),
		`synced ${opt.tag}`,
	];
}

export function lawSync(
	args: string[],
	execPath: string = process.execPath,
): void {
	const { opt } = parseArgs(args, 0, ["tag", "commit", "installation"], USAGE);
	if (!TAG.test(opt.tag) || !COMMIT.test(opt.commit)) throw usage(USAGE);
	for (const line of sync(opt, execPath)) out(line);
}

import { expect } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { human, issuesJson, type Spec, T } from "./cases-fixture";
import { inprocAsync } from "./inproc";
import { CONFIG, installation, lines } from "./input-test-fixture";
import { command, configs } from "./operations-test-fixture";
import { hostPulls, type Pull } from "./pulls-fixture";
import {
	ACTING,
	AT,
	BASE,
	call,
	dir,
	issuesForm,
	JOURNAL,
	LEAD_ID,
	order,
	precinct,
	rows,
	SHA,
	seed,
} from "./test-helpers";

export const PAGES = join(JOURNAL, "src", "fixtures", "pages");
export const CONSTITUTION = readFileSync(
	join(PAGES, "constitution-valid.md"),
	"utf8",
);
// the department page of the fixtures, under the name the tests give it
export const departmentPage = (name: string) =>
	readFileSync(join(PAGES, "department-valid.md"), "utf8").replace(
		"name: fixtures",
		`name: ${name}`,
	);

export const leadIn = (department: string, role = "patrol") =>
	`<!-- lawman: role=${role} stage=lead department=${department} id=${LEAD_ID} sha=${SHA} ${AT} -->`;

export const withLead = (department: string, ...marks: string[]): Spec => ({
	body: [leadIn(department)],
	comments: marks.map((body, i) => [T(10 + i), body]),
});

type Host = {
	login?: string;
	issues?: Record<number, Spec>;
	pulls?: Pull[];
	tree?: Record<string, string>;
};

// The commands of the precinct main: the host and the tree they read.
export function host(h: Host = {}): void {
	const place = configs("main");
	command(place, "identity", `echo ${h.login ?? ACTING}`);
	command(place, "fetch", `echo ${SHA}`);
	mkdirSync(place, { recursive: true });
	writeFileSync(join(place, "issues.json"), issuesJson(h.issues ?? {}));
	writeFileSync(
		join(place, "pulls.json"),
		JSON.stringify(hostPulls(h.pulls ?? [], [ACTING, "maint-a"])),
	);
	command(place, "issues", "cat issues.json");
	command(place, "pulls", "cat pulls.json");
	for (const [path, text] of Object.entries(
		h.tree ?? { "LAWMAN.md": CONSTITUTION },
	)) {
		mkdirSync(dirname(join(place, "tree", path)), { recursive: true });
		writeFileSync(join(place, "tree", path), text);
	}
	mkdirSync(join(place, "tree"), { recursive: true });
	command(place, "files", "cd tree && find . -type f | sed 's|^\\./||' | sort");
	command(place, "file", 'cat "tree/$2"');
}

export function setUp(config: string | null = CONFIG): void {
	installation(config);
	seed((d) => precinct(d, "main"));
}

export const orderOf = (
	role: string,
	f: { issue?: number; department?: string } = {},
) => seed((d) => order(d, "main", role, f));

export const start = (role: string, id = 1, clock = BASE) =>
	call(clock, ["tick", "start", "--role", role, "--order", String(id)]);
export const input = (...args: string[]) =>
	call(BASE, ["tick", "input", ...args]);

// the journal's lines and the label of each fence, the fenced text left out
export function skeleton(out: string): string[] {
	const kept: string[] = [];
	let fence: string | null = null;
	for (const line of lines(out)) {
		if (fence !== null) {
			if (line === fence) fence = null;
			continue;
		}
		const open = /^(~{3,})([a-z]+)$/.exec(line);
		if (open !== null) {
			fence = open[1] ?? null;
			kept.push(line.replace(/^~+/, "~"));
			continue;
		}
		const summary = /^(issues|pulls)=/.exec(line)?.[1];
		kept.push(
			summary ?? (line.startsWith("need=") ? (line.split(" ")[0] ?? "") : line),
		);
	}
	return kept;
}

// a tick start in process that caches the case at the given `input_chars`: the parts it
// stores; `edit` runs after the host is set up
export async function startedAs(
	size: number,
	role: string,
	order: Parameters<typeof orderOf>[1],
	hostSpec: Parameters<typeof host>[0],
	edit = () => {},
) {
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir);
	setUp(`${CONFIG}input_chars: ${size}\n`);
	orderOf(role, order);
	host(hostSpec);
	edit();
	const r = await inprocAsync(BASE, [
		"tick",
		"start",
		"--role",
		role,
		"--order",
		"1",
	]);
	expect(r.code).toBe(0);
	const parts = JSON.parse(
		String(rows("SELECT parts FROM ticks")[0]?.parts),
	) as string[];
	return { parts, out: r.out };
}

export type Note = { id: string; login: string; at: string; body: string };

// a tick start of the response unit on issue 3 with the given body and comments
export const started = (
	size: number,
	body: string,
	notes: Note[] = [],
	tree?: Record<string, string>,
) =>
	startedAs(
		size,
		"response-unit",
		{ issue: 3 },
		{
			issues: { 3: human("OPEN") },
			...(tree === undefined ? {} : { tree }),
		},
		() =>
			writeFileSync(
				join(configs("main"), "issues.json"),
				JSON.stringify(
					issuesForm(
						[
							{
								number: 3,
								state: "OPEN",
								title: "issue 3",
								createdAt: T(9),
								author: { login: ACTING },
								body,
								comments: notes.map((n) => ({
									id: n.id,
									author: { login: n.login },
									body: n.body,
									createdAt: n.at,
								})),
							},
						],
						[ACTING],
					),
				),
			),
	);

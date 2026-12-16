import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as clean from "./clean";
import { EXIT, out } from "./db";
import { capturedAsync, inprocAsync, inprocFed } from "./inproc";
import { installationPlace, launch } from "./launch";
import {
	command,
	configs,
	RECORDS,
	recording,
	shared,
} from "./operations-test-fixture";
import { syncPulls } from "./pulls";
import { BOT } from "./pulls-fixture";
import {
	ACTING,
	addPrecincts,
	BASE,
	cli,
	dir,
	SHA,
	tempDb,
} from "./test-helpers";

tempDb();
beforeEach(() => addPrecincts({ main: 1 }));

// an empty operation says what the role does itself, in one line
const EMPTY_FETCH = /^fetch empty: do it yourself: .+\n$/;
const run = (...args: string[]) => inprocAsync(BASE, ["run", "main", ...args]);
const refused = (operation: string, reason: string, detail = "") =>
	`${operation} failed reason=${reason}\n~~~error\n${detail === "" ? "" : `${detail}\n`}~~~\n`;
const decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("run: the command and its outcome", () => {
	test("a command that succeeds prints its output in the operation's form", async () => {
		command(configs("main"), "fetch", `printf '%s\\n' ${SHA}`);
		expect(await run("fetch")).toEqual({
			code: EXIT.OK,
			out: `revision=${SHA}\n`,
			err: "",
		});
	});

	test("a command that exits non-zero gives exit and its stderr in the fence", async () => {
		command(configs("main"), "fetch", "echo broken >&2\nexit 3");
		expect(await run("fetch")).toEqual({
			code: EXIT.COMMAND,
			out: refused("fetch", "exit", "broken"),
			err: "",
		});
	});

	test("a command that a signal ends gives exit", async () => {
		command(configs("main"), "identity", "kill -TERM $$");
		expect(await run("identity")).toEqual({
			code: EXIT.COMMAND,
			out: refused("identity", "exit"),
			err: "",
		});
	});

	test.each([
		["two lines", "printf 'a\\nb\\n'"],
		["no line", "true"],
		["a value outside the class", "printf '%s\\n' '-a'"],
	])("output with %s is outside the form", async (_, body) => {
		command(configs("main"), "fetch", body);
		const r = await run("fetch");
		expect(r.code).toBe(EXIT.SYNC_INPUT);
		expect(r.out).toBe(
			refused(
				"fetch",
				"form",
				"the output is not one line that holds a revision",
			),
		);
	});

	test("output that is not UTF-8 is outside the form", async () => {
		command(configs("main"), "files", "printf '\\377\\n'");
		expect((await run("files", SHA)).out).toBe(
			refused("files", "form", "the output is not UTF-8"),
		);
	});

	test("a line may end with one newline or one carriage return and newline", async () => {
		command(configs("main"), "identity", "printf 'octo-cat\\r\\n'");
		expect((await run("identity")).out).toBe("login=octo-cat\n");
	});

	test("a file that does not run gives start with an empty fence", async () => {
		command(configs("main"), "fetch", "true", 0o644);
		expect(await run("fetch")).toEqual({
			code: EXIT.COMMAND,
			out: refused("fetch", "start"),
			err: "",
		});
	});

	test("no file makes the operation empty and a step of its own", async () => {
		expect(await run("fetch")).toEqual({
			code: EXIT.OK,
			out: expect.stringMatching(EMPTY_FETCH),
			err: "",
		});
		const listed = await inprocAsync(BASE, ["commands", "main"]);
		expect(listed.out).toContain("\nfetch empty\n");
	});

	test("a folder named after the operation is no command", async () => {
		mkdirSync(join(configs("main"), "fetch"), { recursive: true });
		expect((await run("fetch")).out).toMatch(EMPTY_FETCH);
		expect((await inprocAsync(BASE, ["commands", "main"])).out).toContain(
			"\nfetch empty\n",
		);
	});

	test("a file in place of the precinct folder makes every operation empty", async () => {
		mkdirSync(join(dir, "configs"));
		writeFileSync(configs("main"), "not a folder");
		expect(await run("fetch")).toEqual({
			code: EXIT.OK,
			out: expect.stringMatching(EMPTY_FETCH),
			err: "",
		});
		expect((await inprocAsync(BASE, ["commands", "main"])).out).toContain(
			"\nfetch empty\n",
		);
	});

	test("the command runs in its own folder", async () => {
		command(configs("main"), "files", "pwd -P");
		const r = await run("files", SHA);
		expect(r.out).toContain(`${join("configs", "main")}\n~~~\n`);
	});

	test("a library failure gives clean with an empty fence", async () => {
		command(configs("main"), "file", "printf 'text\\n'");
		const characters = spyOn(clean, "cleanCharacters").mockRejectedValue(
			new Error("the library quotes text"),
		);
		try {
			expect(await run("file", SHA, "a.md")).toEqual({
				code: EXIT.COMMAND,
				out: refused("file", "clean"),
				err: "",
			});
		} finally {
			characters.mockRestore();
		}
	});
});

describe("run: the arguments", () => {
	const started = () => {
		const file = join(configs("main"), RECORDS);
		return existsSync(file) ? readFileSync(file, "utf8") : "";
	};

	test.each([
		["file", ["a b", "a.md"]],
		["file", ["-x", "a.md"]],
		["file", [SHA, "../a.md"]],
		["file", [SHA, "/etc/a"]],
		["files", ["a;b"]],
		["history", [SHA, "a b"]],
		["links", [SHA, "-x"]],
		["decider", ["issue", "01"]],
		["decider", ["issue", "-1"]],
		["decider", ["review", "3"]],
	])("%s %j never reaches the command", async (operation, args) => {
		command(configs("main"), operation, recording("true"));
		expect(await run(operation, ...args)).toEqual({
			code: EXIT.COMMAND,
			out: refused(operation, "argument"),
			err: "",
		});
		expect(started()).toBe("");
	});

	test("an argument outside its class is refused before the file is looked for", async () => {
		expect((await run("files", "a b")).out).toBe(refused("files", "argument"));
	});

	test("arguments that pass their class reach the command unchanged", async () => {
		command(configs("main"), "file", recording(`printf '%s|' "$@"`));
		expect((await run("file", SHA, "docs/a-b_c.md")).out).toBe(
			`~~~file\n${SHA}|docs/a-b_c.md|\n~~~\n`,
		);
		expect(started()).not.toBe("");
	});

	test("an author outside the login class is a usage error, as in sync", async () => {
		const r = await run("issues", "--author", "a b");
		expect(r).toMatchObject({ code: EXIT.USAGE, out: "" });
		expect(r.err).toContain("invalid login");
	});
});

describe("run: the operations", () => {
	test("file prints the text in a file fence, files the list in a files fence", async () => {
		command(configs("main"), "file", "printf 'one\\ntwo\\n'");
		command(configs("main"), "files", "printf 'a.md\\nb c.md\\n'");
		expect((await run("file", SHA, "a.md")).out).toBe(
			"~~~file\none\ntwo\n~~~\n",
		);
		expect((await run("files", SHA)).out).toBe("~~~files\na.md\nb c.md\n~~~\n");
	});

	const A = "a".repeat(40);
	const B = "b".repeat(40);
	const C = "c".repeat(40);
	const answer = (operation: string, body: unknown, guard = "") =>
		command(
			configs("main"),
			operation,
			`${guard}printf '%s' '${JSON.stringify(body)}'`,
		);
	const change = (id: string, path: string) => ({
		id,
		time: "2026-10-14T09:00:00Z",
		path,
		subject: "Subject",
	});

	test("history prints the answer as read; a value outside its class is dropped and the answer is partial", async () => {
		answer("history", {
			present: true,
			changes: [
				change(A, "src/a.ts"),
				change(B, "src/a b.ts"),
				change("abc", "src/c.ts"),
			],
			owners: [
				{ id: A, from: 1, to: 2 },
				{ id: "ABC", from: 3, to: 3 },
			],
		});
		expect(await run("history", SHA, "src/a.ts")).toEqual({
			code: EXIT.OK,
			out: `~~~history\n${JSON.stringify({
				present: true,
				changes: [change(A, "src/a.ts")],
				owners: [{ id: A, from: 1, to: 2 }],
				partial: true,
			})}\n~~~\n`,
			err: "",
		});
	});

	test("links takes many commits; one that the answer omits is unread, not empty", async () => {
		const pull = {
			number: 7,
			mergedAt: "2026-10-14T09:30:00Z",
			title: "Title",
			closes: [3],
		};
		answer(
			"links",
			{
				commits: [
					{ commit: A, pulls: [pull] },
					{ commit: B, pulls: [] },
				],
			},
			`[ "$*" = "${A} ${B} ${C}" ] || exit 9\n`,
		);
		expect(await run("links", A, B, C)).toEqual({
			code: EXIT.OK,
			out: `~~~links\n${JSON.stringify({
				commits: [
					{ commit: A, pulls: [pull] },
					{ commit: B, pulls: [] },
				],
				unread: [C],
				partial: false,
			})}\n~~~\n`,
			err: "",
		});
	});

	test("a links entry whose commit fails the class is dropped and the answer is partial", async () => {
		answer("links", { commits: [{ commit: "a b", pulls: [] }] });
		expect((await run("links", A)).out).toBe(
			`~~~links\n${JSON.stringify({ commits: [], unread: [A], partial: true })}\n~~~\n`,
		);
	});

	test.each([
		["history", [SHA, "a.md"], "{", "not JSON"],
		["history", [SHA, "a.md"], "[]", "the input is not an object"],
		[
			"history",
			[SHA, "a.md"],
			JSON.stringify({
				present: false,
				changes: [],
				owners: [{ id: A, from: 1, to: 1 }],
			}),
			"owners is not empty although the path is not present",
		],
		[
			"history",
			[SHA, "a.md"],
			JSON.stringify({
				present: true,
				changes: [{ ...change(A, "a.md"), time: "x" }],
				owners: [],
			}),
			"a change time is not a time",
		],
		[
			"history",
			[SHA, "a.md"],
			JSON.stringify({
				present: true,
				changes: [{ ...change(A, "a.md"), subject: "a\nb" }],
				owners: [],
			}),
			"a change subject is not one line",
		],
		[
			"links",
			[A],
			JSON.stringify({ commits: [{ commit: B, pulls: [] }] }),
			"commits holds a commit that was not asked",
		],
		[
			"links",
			[A],
			JSON.stringify({
				commits: [
					{ commit: A, pulls: [] },
					{ commit: A, pulls: [] },
				],
			}),
			"commits holds a commit twice",
		],
	])(
		"%s output outside its form is refused: %j %#",
		async (operation, args, body, why) => {
			command(configs("main"), operation, `printf '%s' '${body}'`);
			const r = await run(operation, ...args);
			expect(r.code).toBe(EXIT.SYNC_INPUT);
			expect(r.out).toStartWith(
				`${operation} failed reason=form\n~~~error\n${operation} input rejected: ${why}\n`,
			);
		},
	);

	test("decider prints what the decider command prints on the same form", async () => {
		command(
			configs("main"),
			"decider",
			`printf '%s' '{"lastActor":"Maintainer","writers":["maintainer"]}'`,
		);
		expect(await run("decider", "pull", "7")).toEqual({
			code: EXIT.OK,
			out: "decider=yes actor=Maintainer\n",
			err: "",
		});
	});

	test("a decider form the reader refuses prints form with its message in the fence", async () => {
		command(
			configs("main"),
			"decider",
			`printf '%s' '{"lastActor":"a b","writers":[]}'`,
		);
		const r = await run("decider", "issue", "3");
		expect(r.code).toBe(EXIT.SYNC_INPUT);
		expect(r.out).toStartWith("decider failed reason=form\n~~~error\n");
		expect(r.out).toContain('lastActor is not a valid login: "a b"');
		expect(r.out).toEndWith("\n~~~\n");
	});
});

describe("commands", () => {
	test("prints the folder, then one line for each operation of a precinct", async () => {
		command(configs("main"), "issues", "true");
		command(configs("main"), "file", "true");
		expect(await inprocAsync(BASE, ["commands", "main"])).toEqual({
			code: EXIT.OK,
			out: `folder ${dir}\nfetch empty\nidentity empty\nissues command\npulls empty\ndecider empty\nfile command\nfiles empty\nhistory empty\nlinks empty\n`,
			err: "",
		});
	});

	test("without a precinct it lists the operations of the installation", async () => {
		command(shared(), "verify", "true");
		expect((await inprocAsync(BASE, ["commands"])).out).toBe(
			`folder ${dir}\nrelease empty\nverify command\nlaw-version empty\n`,
		);
	});

	test("a folder without configs makes every operation empty", async () => {
		const out = (await inprocAsync(BASE, ["commands", "main"])).out;
		expect(out.split("\n").slice(1, -1)).toEqual(
			[
				"fetch",
				"identity",
				"issues",
				"pulls",
				"decider",
				"file",
				"files",
				"history",
				"links",
			].map((op) => `${op} empty`),
		);
	});
});

describe("the launch module", () => {
	test("an argument reaches the command unchanged", async () => {
		command(configs("main"), "files", `printf '%s\\n' "$@"`);
		const ran = await launch(configs("main"), "files", ["a b;$(x)", "'\"`"]);
		expect(ran?.ok).toBe(true);
		expect(decoded(ran?.stdout ?? new Uint8Array())).toBe("a b;$(x)\n'\"`\n");
	});

	test("runs a command of the installation from shared", async () => {
		command(shared(), "release", "printf 'v1.0.0\\n'");
		process.env.LAWMAN_DB = join(dir, "journal.sqlite");
		try {
			const ran = await launch(installationPlace(), "release", []);
			expect(ran?.ok).toBe(true);
			expect(decoded(ran?.stdout ?? new Uint8Array())).toBe("v1.0.0\n");
		} finally {
			delete process.env.LAWMAN_DB;
		}
	});

	test("a file that does not start gives null", async () => {
		expect(await launch(configs("main"), "fetch", [])).toBeNull();
	});
});

test("an unknown precinct is a usage error", async () => {
	// old-precedent check
	const c = await inprocFed(
		BASE,
		["old-precedent", "check", "other", "1:2"],
		"",
	);
	expect(c.code).toBe(EXIT.USAGE);
	// run
	const r = await inprocAsync(BASE, ["run", "ghost", "fetch"]);
	expect(r).toMatchObject({ code: EXIT.USAGE, out: "" });
	expect(r.err).toContain("unknown precinct: ghost");
	// syncPulls
	expect(
		(
			await capturedAsync("2026-05-01T00:00:00Z", async () =>
				out(await syncPulls("nowhere", BOT, "{}")),
			)
		).code,
	).toBe(1);
});

test("the arguments %j are a usage error", async () => {
	// lint-body
	for (const args of [
		["extra"],
		["--no-marker", "x"],
		["--marker"],
	] as string[][]) {
		const r = cli(["lint-body", ...args]);
		expect([args, r]).toEqual([
			args,
			{
				code: EXIT.USAGE,
				out: "",
				err: expect.stringContaining("--no-marker"),
			},
		]);
	}
	// run
	for (const args of [
		["fetch", "x"],
		["file", SHA],
		["history", SHA],
		["links"],
		["decider", "issue"],
		["issues"],
		["issues", "--author", ACTING, "--reset", "--reset"],
		["pulls", "--author", ACTING, "--reset"],
		["review"],
		[],
	] as string[][]) {
		const r = await run(...args);
		expect([args, r]).toEqual([
			args,
			{
				code: EXIT.USAGE,
				out: "",
				err: expect.stringContaining("usage: journal run"),
			},
		]);
	}
});

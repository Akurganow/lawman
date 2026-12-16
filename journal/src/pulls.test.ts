import { describe, expect, test } from "bun:test";
import { CLERK_TRACE, readPulls } from "./pulls";
import {
	BOT,
	type Comment,
	hostPulls,
	type Pull,
	type Reactions,
	SPEC,
} from "./pulls-fixture";
import { mark, SHA, trustedOnly } from "./test-helpers";

const rowsOf = (input: string) =>
	readPulls(input, trustedOnly(BOT)).read.map((p) => p.row);
const read = (input: unknown) => rowsOf(JSON.stringify(input));
const readOf = (pulls: Pull[], writers?: string[]) =>
	read(hostPulls(pulls, writers));
const voteOf = (comments: Comment[]) =>
	readOf([{ number: 1, comments }])[0]?.spec;
const spec = (r: Reactions): Comment => ({ body: `Spec\n\n${SPEC}`, ...r });

function rejects(input: string, why: RegExp): void {
	expect(() => readPulls(input, trustedOnly(BOT))).toThrow(why);
}

describe("readPulls validity", () => {
	test("stdin that is not JSON or not an object is rejected", () => {
		rejects("{", /not valid JSON/);
		rejects("[]", /not a JSON object/);
		rejects("null", /not a JSON object/);
	});

	test("writers and pulls must be lists", () => {
		rejects("{}", /writers is not a list/);
		rejects(JSON.stringify({ writers: [] }), /pulls is not a list/);
		rejects(
			JSON.stringify({ writers: {}, pulls: [] }),
			/writers is not a list/,
		);
		rejects(JSON.stringify({ writers: [7], pulls: [] }), /non-text entry/);
	});

	test("a pull request without an integer number is rejected", () => {
		const bad = { writers: [], pulls: [{ number: "7" }] };
		rejects(JSON.stringify(bad), /number/);
		rejects(JSON.stringify({ writers: [], pulls: ["x"] }), /number/);
	});

	test("a well-formed list with no pull requests reads as no rows", () => {
		expect(readOf([])).toEqual([]);
	});

	test("an author or a comment author that is no login is rejected", () => {
		const pull = { number: 1, author: { login: 7 } };
		rejects(
			JSON.stringify({ writers: [], pulls: [pull] }),
			/an author is a login/,
		);
		const commented = {
			number: 1,
			author: BOT,
			closes: [],
			comments: [{ id: "C1", author: 7 }],
			changesRequested: [],
		};
		rejects(
			JSON.stringify({ writers: [], pulls: [commented] }),
			/a comment author is a login/,
		);
	});
});

describe("readPulls rows", () => {
	test("pull requests of trusted authors and deciders enter, ignoring ASCII case", () => {
		const rows = readOf(
			[
				{ number: 1, author: "Lawman-Bot" },
				{ number: 2, author: "stranger" },
				{ number: 3, author: "lawman-bot" },
				{ number: 4 },
				{ number: 5, author: "Alice" },
				{ number: 6, author: { login: "Lawman-Bot" } },
			],
			["alice"],
		);
		expect(rows.map((r) => r.number)).toEqual([1, 3, 4, 5, 6]);
	});

	test("a pull request with no link keeps an empty issues string", () => {
		expect(readOf([{ number: 1 }])[0]?.issues).toBe("");
	});

	test("closes names the issues, ascending", () => {
		expect(readOf([{ number: 1, closes: [12, 2, 7] }])[0]?.issues).toBe(
			"2,7,12",
		);
	});

	test("closes that is not a list of integers is rejected", () => {
		const bad = hostPulls([{ number: 1 }]);
		for (const closes of [null, ["2"], [1.5]]) {
			Object.assign(bad.pulls[0] as object, { closes });
			expect(() => read(bad)).toThrow(/closes/);
		}
	});

	test("closes and fingerprint sources merge ascending without repeats", () => {
		const body = [
			"text",
			"<!-- pipeline-work-fingerprint: a-1 sources=#12,#3 -->",
			"<!-- pipeline-work-fingerprint: b-2 sources=#3,#40 -->",
		].join("\n");
		const issues = readOf([{ number: 1, body, closes: [12, 7] }])[0]?.issues;
		expect(issues).toBe("3,7,12,40");
	});

	test("a fingerprint line that is not exact is ignored", () => {
		const lines = [
			" <!-- pipeline-work-fingerprint: a-1 sources=#1 -->",
			"<!-- pipeline-work-fingerprint: A sources=#2 -->",
			"<!-- pipeline-work-fingerprint: a sources=#3, #4 -->",
			"<!-- pipeline-work-fingerprint: a sources=3 -->",
			"<!-- pipeline-work-fingerprint: a sources=#5 --> tail",
		];
		expect(readOf([{ number: 1, body: lines.join("\n") }])[0]?.issues).toBe("");
	});

	test("a CRLF fingerprint line still counts", () => {
		const body = "<!-- pipeline-work-fingerprint: a sources=#6 -->\r\nmore";
		expect(readOf([{ number: 1, body }])[0]?.issues).toBe("6");
	});

	test("a fingerprint line or the clerk's line is the trace of a role", () => {
		const bodies = [
			"<!-- pipeline-work-fingerprint: a sources=#6 -->",
			`Closes #6\r\n\r\n${CLERK_TRACE}`,
			`Closes #6 ${CLERK_TRACE}`,
			"Closes #6",
		];
		const pulls: Pull[] = bodies.map((body, number) => ({ number, body }));
		pulls.push({ number: 9, body: CLERK_TRACE, author: "alice" });
		const input = hostPulls(pulls, ["alice"]);
		const { read } = readPulls(JSON.stringify(input), trustedOnly(BOT));
		expect(read.map((p) => p.traced)).toEqual([
			true,
			true,
			false,
			false,
			false,
		]);
	});
});

describe("readPulls files, trusted author and spec paths", () => {
	const readAll = (pulls: Pull[]) =>
		readPulls(JSON.stringify(hostPulls(pulls)), trustedOnly(BOT)).read;
	const filesOf = (files: unknown) => readAll([{ number: 1, files }])[0]?.files;

	test("files is the whole list, sorted without repeats; a missing or null field is without files", () => {
		expect(filesOf(["b.ts", "a.ts", "b.ts"])).toEqual(["a.ts", "b.ts"]);
		expect(filesOf([])).toEqual([]);
		expect(filesOf(undefined)).toBeNull();
		expect(filesOf(null)).toBeNull();
	});

	test("a path outside the class makes the pull request without files", () => {
		expect(filesOf(["a.ts", "my file.ts"])).toBeNull();
		expect(filesOf(["../a.ts"])).toBeNull();
	});

	test("files that is no list of text is rejected", () => {
		rejects(
			JSON.stringify(hostPulls([{ number: 1, files: "a.ts" }])),
			/files is not a list/,
		);
		rejects(
			JSON.stringify(hostPulls([{ number: 1, files: [7] }])),
			/files holds a non-text entry/,
		);
	});

	test("the author is trusted or a writer", () => {
		const read = readAll([{ number: 1 }, { number: 2, author: "maint-a" }]);
		expect(read.map((p) => p.trusted)).toEqual([true, false]);
	});

	test("spec paths are those of the newest Spec marker, each part that holds a path", () => {
		const spec = (at: string, paths: string): Comment => ({
			body: mark("spec-writer", "spec", ` sha=${SHA} paths=${paths}`),
			at,
		});
		const [pull] = readAll([
			{
				number: 1,
				comments: [
					spec("2026-10-14T09:00:00Z", "old.ts"),
					spec("2026-10-14T11:00:00Z", "src/a.ts+x:y+src/b.ts"),
				],
			},
		]);
		expect(pull?.specPaths).toEqual(["src/a.ts", "src/b.ts"]);
		expect(readAll([{ number: 2 }])[0]?.specPaths).toEqual([]);
	});
});

describe("readPulls times", () => {
	const withTime = (change: object) => {
		const input = hostPulls([{ number: 1, comments: [spec({})] }]);
		Object.assign(input.pulls[0]?.comments[0] as object, change);
		return input;
	};

	test("a comment time that is no time is rejected", () => {
		for (const createdAt of ["yesterday", "", null, 5])
			expect(() => read(withTime({ createdAt }))).toThrow(/is not a time/);
	});

	test("a review time that is no time is rejected", () => {
		const input = hostPulls([{ number: 1 }]);
		Object.assign(input.pulls[0] as object, {
			changesRequested: [{ login: "maint-a", at: "soon" }],
		});
		expect(() => read(input)).toThrow(/is not a time/);
	});

	test("times in another zone order by the instant", () => {
		const old = {
			...spec({ down: ["maint-a"] }),
			at: "2026-10-14T12:00:00+03:00",
		};
		const fresh = { ...spec({ up: ["maint-a"] }), at: "2026-10-14T10:00:00Z" };
		expect(voteOf([old, fresh])).toBe("up");
	});
});

describe("readPulls spec vote", () => {
	test("none: no Spec comment", () => {
		expect(voteOf([])).toBe("none");
		expect(voteOf([{ body: "plain", up: ["maint-a"] }])).toBe("none");
	});

	test("waiting: a Spec comment without a decider reaction", () => {
		expect(voteOf([spec({})])).toBe("waiting");
	});

	test("up and down from one decider", () => {
		expect(voteOf([spec({ up: ["maint-a"] })])).toBe("up");
		expect(voteOf([spec({ down: ["maint-a"] })])).toBe("down");
	});

	test("one decider with both reactions gives down", () => {
		expect(voteOf([spec({ up: ["maint-a"], down: ["maint-a"] })])).toBe("down");
	});

	test("reactions of non-deciders never count", () => {
		expect(voteOf([spec({ up: ["triager", "reader", "ghost"] })])).toBe(
			"waiting",
		);
		expect(
			voteOf([spec({ up: ["maint-a"], down: ["reader", "triager"] })]),
		).toBe("up");
	});

	test("login case does not matter on either side", () => {
		expect(voteOf([spec({ up: ["MAINT-A"] })])).toBe("up");
		expect(voteOf([spec({ down: ["Maint-C"] })])).toBe("down");
	});

	test("the newest Spec marker names the comment", () => {
		const old = { ...spec({ down: ["maint-a"] }), at: "2026-10-14T09:00:00Z" };
		const fresh = { ...spec({ up: ["maint-a"] }), at: "2026-10-14T11:00:00Z" };
		expect(voteOf([fresh, old])).toBe("up");
		expect(voteOf([old, fresh])).toBe("up");
	});

	test("a Spec marker whose author is an object with the bot's login counts", () => {
		const byBot = { ...spec({ up: ["maint-a"] }), author: { login: BOT } };
		expect(voteOf([byBot])).toBe("up");
	});

	test("a Spec marker by another author is ignored", () => {
		const foreign = { ...spec({ up: ["maint-a"] }), author: "stranger" };
		expect(voteOf([foreign])).toBe("none");
		expect(voteOf([foreign, spec({})])).toBe("waiting");
	});

	test("other markers do not name the Spec comment", () => {
		const other = { body: mark("clerk", "handoff"), up: ["maint-a"] };
		expect(voteOf([other])).toBe("none");
	});

	test("a pull request body marker does not name the Spec comment", () => {
		const rows = readOf([{ number: 1, body: SPEC }]);
		expect(rows[0]?.spec).toBe("none");
	});

	test("a writer named in any case counts", () => {
		const comments = [spec({ up: ["late"] })];
		expect(readOf([{ number: 1, comments }], ["LATE"])[0]?.spec).toBe("up");
	});
});

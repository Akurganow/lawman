import { beforeEach, describe, expect, test } from "bun:test";
import { fed } from "./cases-fixture";
import { EXIT } from "./db";
import { formText } from "./form";
import { readIssues } from "./sync-issues";
import {
	ACTING,
	addPrecincts,
	issuesForm,
	mark,
	rows,
	SHA,
	tempDb,
} from "./test-helpers";

tempDb();

const CREATED = "2026-10-14T09:00:00Z";

beforeEach(() => addPrecincts({ main: 1 }));

describe("sync in process: the issues form", () => {
	test("an object without writers exits 4", async () => {
		const r = await fed({ issues: [] });
		expect(r.code).toBe(EXIT.SYNC_INPUT);
		expect(r.err).toContain(formText("issues"));
	});
});

describe("the issues reader", () => {
	const commentOf = (extra: Record<string, unknown>) =>
		readIssues(
			JSON.stringify({
				writers: ["Maintainer-Fictional", "co-writer"],
				issues: [
					{
						number: 4,
						state: "OPEN",
						createdAt: CREATED,
						author: { login: "reporter-fictional" },
						comments: [
							{
								id: "IC_1",
								author: { login: ACTING },
								body: "text",
								createdAt: CREATED,
								approvedBy: ["Maintainer-Fictional"],
								rejectedBy: [],
								...extra,
							},
						],
					},
				],
			}),
		);

	test("keeps the comment id and both lists, logins in lower case", () => {
		const { writers, issues: read } = commentOf({
			rejectedBy: ["Co-Writer"],
		});
		expect([...writers]).toEqual(["maintainer-fictional", "co-writer"]);
		expect(read[0]?.comments[0]).toMatchObject({
			id: "IC_1",
			approvedBy: ["maintainer-fictional"],
			rejectedBy: ["co-writer"],
		});
	});

	test("a comment id that would split the case line is rejected", () => {
		for (const id of ["c 1", "c1\nneed=court", "c1\t"])
			expect(() => commentOf({ id })).toThrow(formText("issues"));
		expect(commentOf({ id: "IC_kwDO-1=" }).issues[0]?.comments[0]?.id).toBe(
			"IC_kwDO-1=",
		);
	});
});

describe("sync in process: the answer", () => {
	const referral = mark("court", "referral", ` sha=${SHA}`);
	const withComments = (comments: Record<string, unknown>[]) =>
		issuesForm(
			[
				{
					number: 1,
					state: "OPEN",
					createdAt: CREATED,
					author: { login: "reporter-fictional" },
					comments,
				},
			],
			["Maintainer-Fictional"],
		);
	const court = {
		id: "IC_court",
		author: { login: ACTING },
		body: referral,
		createdAt: "2026-10-14T10:00:00Z",
	};
	const stored = () =>
		rows("SELECT answer, answer_id FROM issues WHERE issue = 1")[0];

	test("a later sync over the same issue resets a changed answer", async () => {
		await fed(
			withComments([
				{ ...court, approvedBy: ["maintainer-fictional"], rejectedBy: [] },
			]),
		);
		expect(stored()?.answer).toBe("up");
		await fed(withComments([{ ...court, approvedBy: [], rejectedBy: [] }]));
		expect(stored()).toEqual({ answer: null, answer_id: null });
	});
});

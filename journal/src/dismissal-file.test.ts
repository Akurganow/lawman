import { describe, expect, test } from "bun:test";
import {
	DISMISSED,
	type DismissalFacts,
	dismissalFile,
	issueLine,
	TITLE_LINE,
	verdictLine,
} from "./dismissal-file";
import { headerOf, splitPrecedent } from "./precedent-file";

const URL = "https://example.test/o/r/issues/12";
const FINDING = "tests::dead-code::src/a.ts";
const CLOSED = "2026-11-12T10:30:00Z";
const RULING_URL = "https://example.test/o/r/issues/12#issuecomment-1";
const VERDICT_AT = "2026-11-11T08:00:00Z";

const ACQUITTAL = (words: string) =>
	`## Verdict\n\n${words}\n\n## Rule\n\nnone\n`;

const acquittal = (words: string, url: string | null = RULING_URL) => ({
	stage: "acquittal",
	text: ACQUITTAL(words),
	at: VERDICT_AT,
	url,
});

const facts = (over: Partial<DismissalFacts> = {}): DismissalFacts => ({
	issue: 12,
	url: URL,
	title: "Dead code in the parser",
	leadId: FINDING,
	department: "tests",
	closedAt: CLOSED,
	ruling: acquittal("The code is used by the loader."),
	...over,
});

const written = (over: Partial<DismissalFacts> = {}) =>
	dismissalFile(facts(over));

function headerFields(text: string): Record<string, unknown> {
	const split = splitPrecedent(text);
	if (split === null) throw new Error("no header");
	const lines = split.header.split("\n");
	return Bun.YAML.parse(lines.slice(1, -1).join("\n")) as Record<
		string,
		unknown
	>;
}

// the body read as a reader would: lines outside the fences, and the text of each fence
function bodyOf(text: string) {
	const split = splitPrecedent(text);
	if (split === null) throw new Error("no header");
	const lines = split.body.trim().split("\n");
	const outside: string[] = [];
	const quotes: { fence: string; text: string }[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] as string;
		if (!/^~{3,}$/.test(line)) {
			outside.push(line);
			continue;
		}
		const inner: string[] = [];
		i++;
		while (
			i < lines.length &&
			!(
				/^ {0,3}~+\s*$/.test(lines[i] as string) &&
				(lines[i] as string).trim().length >= line.length
			)
		)
			inner.push(lines[i++] as string);
		if (i >= lines.length) throw new Error("a fence never closes");
		expect((lines[i] as string).trim()).toBe(line);
		quotes.push({ fence: line, text: inner.join("\n") });
	}
	return { outside, quotes };
}

describe("the header and the name", () => {
	test("the fields come in order and the file reads back as a dismissal", async () => {
		const { base, text } = await written();
		expect(base).toBe("2026-11-12-dismissal-issue-12");
		expect(Object.keys(headerFields(text))).toEqual([
			"kind",
			"departments",
			"issue",
			"date",
			"finding",
			"ruling",
		]);
		expect(headerFields(text)).toEqual({
			kind: "dismissal",
			departments: ["tests"],
			issue: 12,
			date: "2026-11-12",
			finding: FINDING,
			ruling: RULING_URL,
		});
		expect(headerOf(text)).toEqual({
			kind: "dismissal",
			departments: ["tests"],
			finding: FINDING,
			issue: 12,
		});
	});

	test("a department outside its class gives an empty list", async () => {
		const { text } = await written({ department: "-" });
		expect(headerFields(text).departments).toEqual([]);
		const odd = await written({ department: "Not A Department" });
		expect(headerFields(odd.text).departments).toEqual([]);
	});

	test("the date is the UTC date of the close", async () => {
		const { base, text } = await written({
			closedAt: "2026-11-13T01:30:00+03:00",
		});
		expect(base).toBe("2026-11-12-dismissal-issue-12");
		expect(headerFields(text).date).toBe("2026-11-12");
	});

	test("the body runs in order: sentence, issue, title, verdict", async () => {
		const { text, cites } = await written();
		expect(cites).toBe(true);
		const { outside, quotes } = bodyOf(text);
		expect(outside).toEqual([
			DISMISSED,
			"",
			issueLine(URL),
			"",
			TITLE_LINE,
			"",
			verdictLine(VERDICT_AT),
		]);
		expect(quotes.map((q) => q.text)).toEqual([
			"Dead code in the parser",
			"The code is used by the loader.",
		]);
		expect(headerFields(text).ruling).toBe(RULING_URL);
	});
});

describe("the verdict", () => {
	test("an acquittal without a ruling URL has no ruling field", async () => {
		const { text } = await written({ ruling: acquittal("Used.", null) });
		expect(headerFields(text)).not.toHaveProperty("ruling");
		expect(bodyOf(text).quotes[1]?.text).toBe("Used.");
	});

	test("an acquittal with no Verdict words has no verdict part and no ruling field", async () => {
		const { text, cites } = await written({
			ruling: {
				stage: "acquittal",
				text: "## Verdict\n\nnone\n",
				at: VERDICT_AT,
				url: RULING_URL,
			},
		});
		const { outside, quotes } = bodyOf(text);
		expect(outside).toEqual([DISMISSED, "", issueLine(URL), "", TITLE_LINE]);
		expect(cites).toBe(false);
		expect(quotes).toHaveLength(1);
		expect(headerFields(text)).not.toHaveProperty("ruling");
	});
});

describe("the hostile sample", () => {
	const LONG_RUN = "~".repeat(9);
	test("a title with a line of tildes stays inside a longer fence", async () => {
		const title = `before\n${LONG_RUN}\nafter`;
		const { text } = await written({ title });
		const { quotes } = bodyOf(text);
		expect(quotes[0]?.text).toBe(title);
		expect(quotes[0]?.fence.length).toBeGreaterThan(9);
	});
});

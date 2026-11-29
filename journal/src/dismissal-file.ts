import { fits } from "./args";
import { cleanCharacters } from "./clean";
import { normalizeTime } from "./db";
import { fenceOf } from "./fence";
import { sectionWords } from "./law-sections";
import { buildPrecedent, DISMISSAL, type Fields } from "./precedent-file";

export const DISMISSED = "The finding is dismissed.";
export const TITLE_LINE = "Title of the lead:";
export const issueLine = (url: string) => `Issue: ${url}`;
export const verdictLine = (at: string) =>
	`The court's verdict, written ${at}:`;

const ACQUITTAL = "acquittal";

export type DismissalFacts = {
	issue: number;
	// null when the host gives no address
	url: string | null;
	title: string;
	leadId: string;
	department: string;
	closedAt: string;
	// the counted ruling: the creation time and text of its comment, and the ruling URL when given
	ruling: {
		stage: string;
		text: string;
		at: string;
		url: string | null;
	} | null;
};

// cites: the file quotes the Verdict of the ruling
export type Dismissal = { base: string; text: string; cites: boolean };

const fenced = (label: string, text: string) => {
	const fence = fenceOf(text);
	return `${label}\n${fence}\n${text}\n${fence}`;
};

function dateOf(closedAt: string): string {
	const time = normalizeTime(closedAt);
	if (time === null) throw new Error("closedAt is not a time");
	return time.slice(0, 10);
}

// The base name and the text of the dismissal file of an acquitted lead.
export async function dismissalFile(facts: DismissalFacts): Promise<Dismissal> {
	const { ruling } = facts;
	const date = dateOf(facts.closedAt);
	const verdict =
		ruling?.stage === ACQUITTAL ? sectionWords(ruling.text, "Verdict") : null;
	const fields: Fields = {
		kind: DISMISSAL,
		departments: fits("department", facts.department) ? [facts.department] : [],
		issue: facts.issue,
		date,
		finding: facts.leadId,
		...(verdict !== null && ruling?.url ? { ruling: ruling.url } : {}),
	};
	const body = [
		DISMISSED,
		...(facts.url === null ? [] : [issueLine(facts.url)]),
		fenced(TITLE_LINE, await cleanCharacters(facts.title)),
		...(verdict === null || ruling === null
			? []
			: [fenced(verdictLine(ruling.at), verdict)]),
	].join("\n\n");
	return {
		base: `${date}-dismissal-issue-${facts.issue}`,
		text: buildPrecedent(fields, body),
		cites: verdict !== null,
	};
}

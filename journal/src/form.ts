import { pick, usage } from "./args";
import { LIST_EXAMPLE, LIST_FORM } from "./catalog-entries";
import { EXIT, Fail, normalizeTime, out } from "./db";
import { asciiLower } from "./markers";

export type FormKind =
	"issues" | "pulls" | "decider" | "history" | "links" | "catalog";

const FORM_USAGE = "form <issues|pulls|decider|history|links|catalog>";

const TIME =
	"The journal normalises every time to YYYY-MM-DDTHH:MM:SSZ, in UTC.";

const COMMON = `A login compares ignoring ASCII case.
One account has one spelling of its login in every field of every form. A host can spell one account differently across its interfaces.
The acting login, acting_login of config.yaml, has the spelling that the operation identity prints. An account that trusted_authors of config.yaml names has the spelling of that key.
${TIME}
A list field is empty when the host has no such thing.
An author is a login as text or an object with that login, and null when the host gives none.`;

const WHOLE =
	"The command returns the whole list and exits non-zero when it cannot.";

const TEXTS: Record<FormKind, string> = {
	issues: `issues, for sync. One object.
${COMMON}
${WHOLE}

Fields:
  writers: the logins that may write to the repository, access inherited from a group included
  issues: one entry per issue of the repository, open and closed

Each entry of issues:
  number: the issue number, an integer
  state: OPEN or CLOSED
  stateReason: COMPLETED when closed as done, NOT_PLANNED when closed otherwise, null when open or unknown
  title: the title
  url: the address that opens the issue in a browser, as the host reports it. Leave it out when the host gives none
  createdAt, closedAt: times. closedAt is null while the issue is open
  author: the login of its author
  body: the body text
  comments: comments by people and accounts, oldest first.
    The host's own event notes are not comments

Each comment:
  id: the host's id of the comment, as text, the one that reads it back later
  author: the login of its author
  body: the body text
  createdAt: a time
  approvedBy: the logins that reacted with the thumbs up reaction, every page read
  rejectedBy: the logins that reacted with the thumbs down reaction, every page read
  Both lists matter only on open issues, on comments written by a trusted author: the acting login or a login that trusted_authors of config.yaml names. Leave them empty elsewhere.`,
	pulls: `pulls, for sync --pulls. One object.
${COMMON}
${WHOLE}

Fields:
  writers: the logins that may write to the repository, access inherited from a group included
  pulls: one entry per open pull request

Each entry of pulls:
  number: the pull request number, an integer
  url: the address that opens the pull request in a browser, as the host reports it. Leave it out when the host gives none
  author: the login of its author
  body: its body text
  closes: the numbers of the issues of the same repository that it closes when merged
  files: every path that the pull request changes, a renamed file under both names, the whole list. Leave the field out when the host cannot give the whole list
  comments: its conversation comments, oldest first
  changesRequested: each reviewer whose latest review asks for changes, with login and at

Each comment:
  id: the host's id of the comment, as text, the one that reads it back later
  author: the login of its author
  url: the address that opens the comment in a browser, as the host reports it. Leave it out when the host gives none
  createdAt: a time
  body: the body text
  approvedBy: the logins that reacted with approval, the thumbs up reaction
  rejectedBy: the logins that reacted with rejection, the thumbs down reaction`,
	decider: `decider, for decider. One object.
${COMMON}

Fields:
  lastActor: the login of whoever made the last close or reopen of the number in question, null when none
  writers: as in pulls`,
	history: `history, for run history. One object.
${TIME}
${WHOLE}
A clone that lacks part of the history makes the command exit non-zero.

Fields:
  present: true when the path exists at the revision, false when it does not
  changes: every change that touched the path up to the revision, a rename followed to the names the path had before. One entry per change, in any order
  owners: the lines of the path at the revision, as runs. One entry per run of consecutive lines that the same change last wrote. Empty when the path is not present, a folder or a binary file

Each change:
  id: the full id of the change, 40 or 64 lowercase hexadecimal characters
  time: when the change was made, a time
  path: the name that the asked file or folder had in that change, never the name of a file inside the folder
  subject: the first line of the change's message, without its line break

Each owner:
  id: the full id of the change that last wrote the lines, as in changes
  from, to: the first and last line of the run, counted from 1, both included`,
	links: `links, for run links. One object.
${TIME}
${WHOLE}
An empty pulls list means that the host gave no link for the commit when it was asked. A commit that is missing from commits counts as not read.

Fields:
  commits: one entry per commit that the command was asked about

Each entry of commits:
  commit: the commit exactly as the command was given it
  pulls: the pull requests whose merge brought the commit into the default branch

Each pull:
  number: the pull request number, an integer
  mergedAt: when it was merged, a time
  title: the title, one line
  closes: the numbers of the issues of the same repository that the merge closed, empty when it closed none`,
	catalog: LIST_FORM,
};

const EXAMPLES: Record<FormKind, unknown> = {
	issues: {
		writers: ["maintainer"],
		issues: [
			{
				number: 3,
				state: "CLOSED",
				stateReason: "COMPLETED",
				title: "Example issue",
				url: "https://host.example/owner/repo/issues/3",
				createdAt: "2026-10-14T09:00:00Z",
				closedAt: "2026-10-15T09:00:00Z",
				author: { login: "reporter" },
				body: "Example body",
				comments: [
					{
						id: "IC_example_1",
						author: { login: "maintainer" },
						body: "Example comment",
						createdAt: "2026-10-14T10:00:00Z",
						approvedBy: [],
						rejectedBy: [],
					},
				],
			},
		],
	},
	pulls: {
		writers: ["maintainer"],
		pulls: [
			{
				number: 7,
				url: "https://host.example/owner/repo/pull/7",
				author: "lawman-bot",
				body: "Example body",
				closes: [3],
				files: ["src/new-name.ts", "src/old-name.ts"],
				comments: [
					{
						id: "IC_example_1",
						url: "https://host.example/owner/repo/pull/7#comment-1",
						author: "lawman-bot",
						createdAt: "2026-10-14T09:00:00Z",
						body: "Example comment",
						approvedBy: ["maintainer"],
						rejectedBy: [],
					},
				],
				changesRequested: [{ login: "maintainer", at: "2026-10-14T12:00:00Z" }],
			},
		],
	},
	decider: {
		lastActor: "maintainer",
		writers: ["maintainer", "co-writer"],
	},
	history: {
		present: true,
		changes: [
			{
				id: "89abcdef0123456789abcdef0123456789abcdef",
				time: "2026-10-14T09:00:00Z",
				path: "src/new-name.ts",
				subject: "Rename the module",
			},
			{
				id: "0123456789abcdef0123456789abcdef01234567",
				time: "2026-09-01T09:00:00Z",
				path: "src/old-name.ts",
				subject: "Add the module",
			},
		],
		owners: [
			{ id: "0123456789abcdef0123456789abcdef01234567", from: 1, to: 12 },
			{ id: "89abcdef0123456789abcdef0123456789abcdef", from: 13, to: 40 },
		],
	},
	links: {
		commits: [
			{
				commit: "89abcdef0123456789abcdef0123456789abcdef",
				pulls: [
					{
						number: 7,
						mergedAt: "2026-10-14T09:30:00Z",
						title: "Rename the module",
						closes: [3],
					},
				],
			},
			{ commit: "0123456789abcdef0123456789abcdef01234567", pulls: [] },
		],
	},
	catalog: LIST_EXAMPLE,
};

export const exampleOf = (kind: FormKind) => {
	const example = EXAMPLES[kind];
	return typeof example === "string"
		? example
		: JSON.stringify(example, null, 2);
};

export const formText = (kind: FormKind) =>
	`${TEXTS[kind]}\n\nExample:\n${exampleOf(kind)}`;

export const inputRejected = (kind: FormKind, message: string) =>
	new Fail(EXIT.SYNC_INPUT, `${message}\n\n${formText(kind)}`);

export const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

export const text = (v: unknown) => (typeof v === "string" ? v : "");

export function listOf(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): unknown[] {
	if (!Array.isArray(value)) throw reject(`${what} is not a list`);
	return value;
}

export function timeOf(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): string {
	const time = normalizeTime(text(value));
	if (time === null) throw reject(`${what} is not a time`);
	return time;
}

export function loginList(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): string[] {
	return listOf(value, what, reject).map((login) => {
		if (typeof login !== "string")
			throw reject(`${what} holds a non-text entry`);
		return asciiLower(login);
	});
}

// an author is a login, an object with a login, or null; any other value would lose the identity silently.
// The result is "" when the host gives no author.
export function authorLogin(
	value: unknown,
	what: string,
	reject: (why: string) => Fail,
): string {
	if (value === undefined || value === null) return "";
	const login = isRecord(value) ? value.login : value;
	if (typeof login !== "string")
		throw reject(`${what} is a login, an object with a login, or null`);
	return login;
}

export function form(args: string[]): void {
	const [kind] = args;
	if (args.length !== 1 || pick(TEXTS, kind) === undefined)
		throw usage(FORM_USAGE);
	out(formText(kind as FormKind));
}

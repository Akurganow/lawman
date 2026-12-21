import { parsePart, printPart, usage } from "./args";
import { CleanFailed, parseTextWords, printText } from "./cache-text";
import { EXIT, Fail, open } from "./db";
import { inputChars, readConfig } from "./input-files";
import { framed, pack } from "./input-parts";

const TEXT_USAGE =
	"text <p> <issue|pull> <n> body|all|comment <at> <j> [--part <k>]";
const CLEAN_FAILED =
	"text: a library failed while cleaning the text; run the command again";
const NO_TEXT =
	"text: the cache holds no such text; read it from the host yourself, as for a self step";
const NO_COMMENTS =
	"text: the journal holds no comments of that pull request; name that in Blockers";

// The arguments name one text, as a `full` or a `spec` line gives them, or all texts of a pull
// request. The journal is read, not the host.
export async function textCommand(args: string[]): Promise<number> {
	const named = args.at(-2) === "--part";
	const words = named ? args.slice(0, -2) : args;
	const key = parseTextWords(words);
	const k = parsePart(named ? args.at(-1) : undefined, TEXT_USAGE);
	if (key === null) throw usage(TEXT_USAGE);
	const size = inputChars(readConfig());
	const db = open();
	let blocks: Awaited<ReturnType<typeof printText>>;
	try {
		blocks = await printText(db, key);
	} catch (e) {
		if (e instanceof CleanFailed) throw new Fail(EXIT.USAGE, CLEAN_FAILED);
		throw e;
	} finally {
		db.close();
	}
	if (blocks === null)
		throw new Fail(EXIT.USAGE, key.part === "all" ? NO_COMMENTS : NO_TEXT);
	const parts = framed(pack(blocks, size), () => "text");
	return printPart(parts, k);
}

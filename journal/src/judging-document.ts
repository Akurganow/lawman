import { posix } from "node:path";
import type { PageLint } from "./lint";
import { stripCr } from "./markers";

export const listed = (files: string, path: string) =>
	files.split("\n").map(stripCr).includes(path);

// A department page that works only with a judging document is not needed where no
// constitution line names one in the tree. The duty desk applies it at the issue and at the
// close of a patrol order, the role's tick at the take.
export const lacksDocument = (
	lint: Pick<PageLint, "requiresDocument">,
	departments: [string, string][],
	files: string,
	department: string,
): boolean =>
	lint.requiresDocument === true &&
	!departments.some(
		([name, path]) =>
			name === department &&
			path !== "none" &&
			listed(files, posix.normalize(path)),
	);

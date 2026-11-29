// The lines stand in a fence. Each line starts with its own verb, so no line of
// them is a run of `~` that ends it.
const fenced = (lines: string[]) => `~~~\n${lines.join("\n")}\n~~~`;

export type Change = { name: string; was: string | null; now: string | null };

// One line for each changed file: the kind of change and the file's name.
export function precedentBody(source: string | undefined, changes: Change[]) {
	const lines = changes.map(({ name, was, now }) => {
		const verb = now === null ? "cancel" : was === null ? "new" : "refine";
		return `${verb} ${name}`;
	});
	const opening =
		source === undefined
			? "Records the changes of the precedents. Merge them to make them binding."
			: `Records the precedents of the court ruling ${source}. Merge it to make them binding.`;
	return `${opening}\n\n${fenced(lines)}\n`;
}

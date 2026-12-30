export interface PreparedCoachPrompt {
	text: string;
	englishText: string;
	placeholders: { token: string; display: string }[];
}

export function* coachProtectedText(input: string) {
	const pattern = /^ {0,3}(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$)|(`+)(?!`)[\s\S]*?(?<!`)\2(?!`)|\b[a-z][a-z\d+.-]*:\/\/[^\s<>`]+|(?:\b[A-Za-z]:[\\/]|\\\\|~?\/|\.{1,2}[\\/]|\b[\w.-]+[\\/])[^\s<>`]+|\b[\w-]+\.[a-zA-Z\d]{1,12}\b|\[\[COACH_+\d+\]\]/gim;
	for (let match = pattern.exec(input); match; match = pattern.exec(input)) {
		let display = match[0];
		if (match[1]) {
			const fence = match[1];
			const closing = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[\\t ]*(?=\\r?$)`, "gm");
			closing.lastIndex = pattern.lastIndex;
			const close = closing.exec(input);
			const body = input.slice(pattern.lastIndex, close?.index ?? input.length);
			const count = body ? body.replace(/\r?\n$/, "").split(/\r?\n/).length : 0;
			display = `\n[code block, ${count} lines]\n`;
			pattern.lastIndex = close ? closing.lastIndex : input.length;
		}
		yield { start: match.index, end: pattern.lastIndex, display };
	}
}

/** Terms that the coach leaves as written, as examples for the model. The coach finds others by their shape. */
export const technicalTerms: readonly string[] = ["git", "diff", "repo", "PR", "config", "refactor", "lint"];
const knownTerms = new Set(technicalTerms.map(term => term.toLowerCase()));
/** Inner capitals, all capitals, an underscore, or letters with digits: `useState`, `API`, `max_tokens`, `v2`. */
const TERM_SHAPE = /\p{Ll}\p{Lu}|^\p{Lu}{2,}s?$|_|\p{L}\p{N}|\p{N}\p{L}/u;

/** Whether a word is a technical term or a name. A capital letter makes a name, except where a sentence `starts`. */
export function isTechnicalTerm(word: string, starts: boolean): boolean {
	return knownTerms.has(word.toLowerCase()) || TERM_SHAPE.test(word) || (!starts && /^\p{Lu}/u.test(word) && !/^I(?:['’]|$)/.test(word));
}

/** What Coach memory keeps in place of a protected text, given as it is shown. */
export function protectedStandIn(display: string): string {
	// These only look like file names.
	if (/^(?:e\.g|i\.e)$/i.test(display)) return display;
	if (/^[a-z][a-z\d+.-]*:\/\//i.test(display)) return "[link]";
	return /^[`[]/.test(display) ? "[code]" : "[path]";
}

export function prepareCoachPrompt(input: string, promptCommandNames: ReadonlySet<string>): PreparedCoachPrompt | undefined {
	const command = /^\/(\S*)(?:\s+([\s\S]*))?$/.exec(input.trimStart());
	if (command) {
		const name = command[1]!;
		if (name !== "btw" && !/^skill:.+/.test(name) && !promptCommandNames.has(name)) return undefined;
		input = command[2] ?? "";
	}
	if (!input.trim()) return undefined;
	const placeholders: PreparedCoachPrompt["placeholders"] = [];
	let prefix = "[[COACH_";
	while (input.includes(prefix)) prefix = prefix.replace("COACH", "COACH_");
	let englishText = "";
	let text = "";
	let end = 0;
	for (const { start, end: protectedEnd, display } of coachProtectedText(input)) {
		const token = `${prefix}${placeholders.length + 1}]]`;
		text += input.slice(end, start) + token;
		englishText += `${input.slice(end, start)} `;
		end = protectedEnd;
		placeholders.push({ token, display });
	}
	text += input.slice(end);
	englishText += input.slice(end);
	return { text, englishText, placeholders };
}

/** Whether the rewrite keeps every placeholder once and in order. */
export function keepsCoachPlaceholders(rewrite: string, prompt: PreparedCoachPrompt): boolean {
	const tokens = rewrite.match(/\[\[COACH_+\d+\]\]/g) ?? [];
	return tokens.length === prompt.placeholders.length && tokens.every((token, index) => token === prompt.placeholders[index]!.token);
}

/** Whether a reply line names only placeholders the prompt has. */
export function namesCoachPlaceholders(line: string, prompt: PreparedCoachPrompt): boolean {
	return (line.match(/\[\[COACH_+\d+\]\]/g) ?? []).every(token => prompt.placeholders.some(item => item.token === token));
}

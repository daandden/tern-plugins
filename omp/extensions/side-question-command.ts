const search = "mcp__keenable_search_web_pages";
const fetch = "mcp__keenable_fetch_page_content";

/** Tells the model how to call the tools of `tools` that the main session offers as bash commands. */
export function commandInstructions(tools: readonly string[]): string {
	const keenable = tools.includes(search) && tools.includes(fetch);
	const names = [...(keenable ? [search, fetch] : []), ...(tools.includes("lsp") ? ["lsp"] : [])];
	if (!names.length) return "";
	return [
		`Call ${names.join(", ")} as a tool of its own, or as bash with only its name followed by -j and one single-quoted JSON object.`,
		...(keenable ? [`Use query and objective for ${search}, urls for ${fetch}.`] : []),
		...(names.includes("lsp") ? ["Use action, file, line, symbol, query for lsp. It only reads: rename, rename_file, code_actions, reload, and request fail."] : []),
		"No shell, files, or other commands run.",
	].join(" ");
}

const searchFlags = new Set([
	"query", "site", "exclude_domains", "acquired_after", "acquired_before", "published_after", "published_before",
	"query_time", "snippet_max_length", "max_results", "objective", "session_id", "output_format", "mode",
	"disable_cards", "moderation",
]);
const fetchFlags = new Set(["urls", "max_chars", "prompt", "max_age_hours", "url", "live", "session_id", "output_format"]);
const lspFlags = new Set(["action", "file", "line", "symbol", "query", "timeout"]);
const numbers = new Set(["line", "max_age_hours", "max_chars", "max_results", "snippet_max_length", "timeout"]);
/** The commands a Side question may run, with their flags and the flag that a bare word fills. */
const commands: Readonly<Record<string, { flags: ReadonlySet<string>; positional: string }>> = {
	[search]: { flags: searchFlags, positional: "query" },
	[fetch]: { flags: fetchFlags, positional: "query" },
	lsp: { flags: lspFlags, positional: "action" },
};

function validValue(key: string, value: unknown): boolean {
	if (key === "urls" || key === "exclude_domains") {
		return Array.isArray(value) && value.length > 0 && value.every(item => typeof item === "string" && item.trim());
	}
	if (key === "disable_cards" || key === "live") return typeof value === "boolean";
	if (numbers.has(key)) return key === "max_age_hours" ? Number.isFinite(value) : Number.isSafeInteger(value);
	return typeof value === "string" && !!value.trim();
}

function hasUniqueFlatKeys(text: string, parsed: object): boolean {
	let keys = 0;
	for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) {
		if (token[0] === ":") keys++;
	}
	return keys === Object.keys(parsed).length;
}

function jsonArguments(text: string): Record<string, unknown> | undefined {
	try {
		const args = JSON.parse(text);
		if (!args || typeof args !== "object" || Array.isArray(args)) return;
		if (hasUniqueFlatKeys(text, args)) return args;
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
	}
}

/** Reads `command` as one call of an allowed tool. Anything a shell would act on, and any other command, gives undefined. */
export function sideCommand(command: string): { name: string; arguments: Record<string, unknown> } | undefined {
	if (/[\x00-\x08\x0a-\x1f\x7f$`]/.test(command)) return;
	const head = /^[ \t]*(\w+)[ \t]+/.exec(command);
	if (!head) return;
	const name = head[1];
	if (!Object.hasOwn(commands, name)) return;
	const { flags, positional } = commands[name];
	let args: Record<string, unknown> = {};
	const option = /(?:-j|--[a-z]+(?:-[a-z]+)*)(?=[ \t=]|$)/y;
	const word = /(?:'([^']*)'|"((?:[^"\\]|\\["\\])*)"|([\w.:/,+%=-]+))(?=[ \t]|$)[ \t]*/y;
	let at = head[0].length;
	while (at < command.length) {
		option.lastIndex = at;
		const flag = option.exec(command)?.[0];
		const json = flag === "-j" || flag === "--json";
		const key = flag ? flag.replace(/^--(?:no-)?/, "").replaceAll("-", "_") : positional;
		const repeatable = key === "urls" || key === "exclude_domains";
		if (!json && (!flags.has(key) || (!repeatable && Object.hasOwn(args, key)))) return;
		if (flag) {
			at = option.lastIndex;
			const negative = flag.startsWith("--no-");
			const toggle = key === "disable_cards" || key === "live";
			if (command[at] === "=") {
				if (toggle) return;
				at++;
			} else {
				while (command[at] === " " || command[at] === "\t") at++;
			}
			if (toggle) {
				args[key] = !negative;
				continue;
			}
			if (negative) return;
		}
		word.lastIndex = at;
		const match = word.exec(command);
		if (!match) return;
		const [, single, double, bare] = match;
		const value = single ?? double?.replace(/\\(["\\])/g, "$1") ?? bare;
		at = word.lastIndex;
		if (json) {
			if (bare || at !== command.length || Object.keys(args).length) return;
			const object = jsonArguments(value);
			if (!object) return;
			args = object;
			break;
		}
		if (!value || value.startsWith("@") || /^-(?!\d)/.test(value)) return;
		if (repeatable) {
			const list = (args[key] ??= []) as string[];
			list.push(value);
		} else if (numbers.has(key)) {
			if (!/^-?\d+(?:\.\d+)?$/.test(value)) return;
			args[key] = Number(value);
		} else {
			args[key] = value;
		}
	}
	for (const [key, argument] of Object.entries(args)) {
		if (!flags.has(key) || !validValue(key, argument)) return;
	}
	if (name === fetch ? Object.hasOwn(args, "url") === Object.hasOwn(args, "urls") : !args[positional]) return;
	return { name, arguments: args };
}

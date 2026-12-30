import { expect, test } from "bun:test";
import { sideCommand } from "../extensions/side-question-command";

const search = "mcp__keenable_search_web_pages";
const fetch = "mcp__keenable_fetch_page_content";

test("Side questions accept one quoted Keenable JSON object without splitting its text", () => {
	expect(sideCommand(`${search} -j '{"query":"rock & roll", "max_results":3}'`)).toEqual({
		name: search,
		arguments: { query: "rock & roll", max_results: 3 },
	});
	expect(sideCommand(String.raw`${fetch} --json "{\"urls\":[\"https://example.org\"]}"`)).toEqual({
		name: fetch,
		arguments: { urls: ["https://example.org"] },
	});
});

test("Side questions reject ambiguous JSON, shell syntax, file arguments and other commands", () => {
	const valid = `${search} -j '{"query":"books"}'`;
	for (const command of [
		`${search} --query '   '`,
		`${search} -j '{"query":"a","query":"b"}'`,
		String.raw`${search} -j '{"query":"a","\u0071uery":"b"}'`,
		`${search} -j '{"query":"$(date)"}'`,
		`${search} -j '{"query":"\`date\`"}'`,
		`${search} -j '{"query":\n"x"}'`,
		`${search} -j '{"query":}'`,
		`${search} -j '["books"]'`,
		`${fetch} -j '{"url":"https://example.org","urls":["https://example.com"]}'`,
		`${fetch} --url https://example.org --urls https://example.com`,
		`${search} -j '{"query":"books","__proto__":{}}'`,
		`${search} -j '{"query":"books","max_results":1e999}'`,
		`${search} -j '{"query":"books"}`,
		`${search} -j '{"query":"books"}' --query dogs`,
		`${search} -j @args.json`,
		`${search} -`,
		`env ${valid}`,
		`echo ${valid}`,
		`mcp__keenable_create_monitor -j '{"name":"books"}'`,
		`mcp__other_search_web_pages -j '{"query":"books"}'`,
		`${valid}; echo x`,
		`${valid} | cat`,
		`${valid} && ${valid}`,
		`${valid}\n${valid}`,
		`${valid} 2>out`,
		`${valid} <in`,
		`${valid} # comment`,
	]) expect(sideCommand(command), command).toBeUndefined();
});

test("Side questions translate Keenable flags to typed arguments", () => {
	expect(sideCommand(`${search} "news today" --site=example.org --published-after 7d --disable-cards --max-results 2`)).toEqual({
		name: search,
		arguments: { query: "news today", site: "example.org", published_after: "7d", disable_cards: true, max_results: 2 },
	});
	expect(sideCommand(`${search} --query '2026' --objective="Find dates" --exclude-domains example.org --no-disable-cards`)).toEqual({
		name: search,
		arguments: { query: "2026", objective: "Find dates", exclude_domains: ["example.org"], disable_cards: false },
	});
	expect(sideCommand(`${fetch} --urls 'https://example.org/?a=1&b=2' --urls https://example.com --max-age-hours 0.5 --max-chars 200`)).toEqual({
		name: fetch,
		arguments: { urls: ["https://example.org/?a=1&b=2", "https://example.com"], max_age_hours: 0.5, max_chars: 200 },
	});
	for (const input of [
		"books --query more",
		"books --site a --site b",
		"books --disable-cards --no-disable-cards",
		"books --bogus value",
		"books --max-results 1x",
		"books --objective",
		"books extra",
		"books --site @file",
		"--query --site",
		"--query $(date)",
		'--query "$HOME"',
		"--query 'books'&&echo",
		"--query books>out",
		"--query books*",
		"--query books\\;date",
		"--query 'x'\"y\"",
	]) expect(sideCommand(`${search} ${input}`), input).toBeUndefined();
});

test("Side questions translate lsp commands and leave its edit arguments out", () => {
	expect(sideCommand("lsp references --file src/a.ts --line 12 --symbol 'rank#2'")).toEqual({
		name: "lsp",
		arguments: { action: "references", file: "src/a.ts", line: 12, symbol: "rank#2" },
	});
	expect(sideCommand(`lsp -j '{"action":"symbols","file":"*","query":"rank"}'`)).toEqual({
		name: "lsp",
		arguments: { action: "symbols", file: "*", query: "rank" },
	});
	for (const command of [
		"lsp --file src/a.ts",
		"lsp rename --file src/a.ts --line 1 --symbol a --new-name b",
		"lsp code_actions --file src/a.ts --apply",
		`lsp -j '{"action":"request","query":"workspace/executeCommand","payload":"{}"}'`,
		"lsp hover --file src/a.ts --line 1x",
		"lsp status; pwd",
	]) expect(sideCommand(command), command).toBeUndefined();
});

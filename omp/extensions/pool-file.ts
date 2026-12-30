import { isEnoent, isRecord } from "@oh-my-pi/pi-utils";
import * as fs from "node:fs";

export const POOL_PROVIDER = "pool";

export function poolName(selector: string | undefined): string | undefined {
	return selector?.startsWith(`${POOL_PROVIDER}/`) ? selector.slice(POOL_PROVIDER.length + 1).split(":")[0] : undefined;
}

export type Pool =
	| { readonly name: string; readonly selectors: readonly string[] }
	| { readonly name: string; readonly mistake: string };

const NAME = /^[A-Za-z0-9][\w.-]*$/;

function parsePool(name: string, value: unknown): Pool {
	if (!Array.isArray(value) || value.length === 0) return { name, mistake: "its value must be a list of models" };
	const bad = value.find(entry => typeof entry !== "string" || !/^[^/\s]+\/\S+$/.test(entry));
	if (bad !== undefined) return { name, mistake: `${JSON.stringify(bad)} is not a model like anthropic/claude-opus-5-6:high` };
	const selectors = value as string[];
	const nested = selectors.find(selector => selector.startsWith(`${POOL_PROVIDER}/`));
	if (nested) return { name, mistake: `${nested} is a Pool, and a Pool can hold only real models` };
	return { name, selectors };
}

export function readPools(file: string): Pool[] {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (error) {
		if (isEnoent(error)) return [];
		throw error;
	}
	let parsed: unknown;
	try {
		parsed = Bun.YAML.parse(text);
	} catch (error) {
		const mistake = `pools.yml is not valid YAML: ${error instanceof Error ? error.message : String(error)}`;
		return [...text.matchAll(/^([A-Za-z0-9][\w.-]*)\s*:/gm)].map(match => ({ name: match[1]!, mistake }));
	}
	if (!isRecord(parsed)) return [];
	return Object.entries(parsed).filter(([name]) => NAME.test(name)).map(([name, value]) => parsePool(name, value));
}

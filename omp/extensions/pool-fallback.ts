import type { Model } from "@oh-my-pi/pi-ai";
import type { ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import {
	expandDefaultRetryFallbackChains,
	findRetryFallbackCandidates,
	isRetryFallbackModelKey,
	resolveRetryFallbackChainKey,
	type RetryFallbackChains,
} from "@oh-my-pi/pi-coding-agent/session/retry-fallback-chains";
import { cfgRetryFallbackChains, cfgRetryFallbackRevertPolicy } from "@oh-my-pi/pi-coding-agent/session/settings";
import { type Member, type PoolLevel, selectorOf } from "./pool-balancer";
import { nameOf, selectsModel } from "./pool-chat";
import { poolName } from "./pool-file";

/**
 * omp reads one set of fallback lists for all work of a session, and a subagent reads its parent's.
 * So the advisor's lists carry the user's own ones along under these keys, for the work they are not meant for.
 */
const OWN_ROLE = "omp-tools.pool-own-advisor";
const OWN_MODEL = "omp-tools.pool-own-advisor-model:";
const BEFORE_REFUSAL = "omp-tools.pool-before-refusal:";
/** Says that `retry.fallbackRevertPolicy` is `never` only for the advisor. */
const OWN_RETURN = "omp-tools.pool-own-return";

/** How many subagents of one session can wait for their start. */
const MAX_SPAWNS = 500;
/** Tells a subagent, also on a worker thread, that it is Pool work. Its own list cannot: any entry there is a model that omp may run. */
const spawnKey = (id: string) => `omp-tools.pool-spawn:${encodeURIComponent(id)}:`;

export interface PoolWork {
	readonly pool: string;
	/** Its models, best first, and then the user's own list. */
	readonly selectors: readonly string[];
}

export function spawnOf(settings: Settings, id: string): PoolWork | undefined {
	const prefix = spawnKey(id);
	const found = Object.entries(cfgRetryFallbackChains.get(settings)).find(([key]) => key.startsWith(prefix));
	return found && { pool: decodeURIComponent(found[0].slice(prefix.length)), selectors: found[1] };
}

interface Lookup {
	readonly settings: Settings;
	readonly registry: ModelRegistry;
	readonly model: Model;
	readonly level: PoolLevel;
	readonly role: string | undefined;
}

function find(chains: RetryFallbackChains, { settings, registry, model, level, role }: Lookup, own: boolean) {
	const context = {
		chains: expandDefaultRetryFallbackChains(chains, Object.keys(settings.getModelRoles())),
		getModelRole: (name: string) => (own && name === "advisor" && OWN_ROLE in cfgRetryFallbackChains.get(settings) ? undefined : settings.getModelRole(name)),
		modelLookup: registry,
	};
	const selector = selectorOf({ model, level });
	const key = resolveRetryFallbackChainKey(context, selector, model, role);
	if (key === undefined) return undefined;
	const selectors = findRetryFallbackCandidates(context, key, selector, model, { allowMissingPrimary: true }).map(({ raw }) => raw);
	return { key, selectors };
}

/** On omp 19.9.1, a model key takes precedence over every role. */
function replaceModel(lists: RetryFallbackChains, under: RetryFallbackChains, prefix: string, key: string, selectors: readonly string[]) {
	const own = under[key];
	lists[prefix + (own ? "set:" : "absent:") + encodeURIComponent(key)] = own ?? [];
	lists[key] = [...selectors];
}

function restoreModels(chains: RetryFallbackChains, prefix: string) {
	for (const key of Object.keys(chains)) {
		if (!key.startsWith(prefix)) continue;
		const [state, encoded] = key.slice(prefix.length).split(":");
		const model = decodeURIComponent(encoded!);
		if (state === "set") chains[model] = chains[key]!;
		else delete chains[model];
		delete chains[key];
	}
}

function userLists(settings: Settings): RetryFallbackChains {
	const { [OWN_ROLE]: role, [OWN_RETURN]: _, ...chains } = cfgRetryFallbackChains.get(settings);
	restoreModels(chains, BEFORE_REFUSAL);
	if (role) chains.advisor = role;
	restoreModels(chains, OWN_MODEL);
	return chains;
}

export interface OwnList {
	/** Whether the user wrote it for the model, which omp prefers to a list for a role. */
	readonly forModel: boolean;
	readonly selectors: readonly string[];
}

/** A list that omp would borrow from another role does not count. */
export function ownList(work: Lookup): OwnList {
	const found = find(userLists(work.settings), work, true);
	if (!found) return { forModel: false, selectors: [] };
	const forModel = isRetryFallbackModelKey(found.key);
	if (!forModel && found.key !== work.role && found.key !== "default") return { forModel, selectors: [] };
	return { forModel, selectors: found.selectors.filter(entry => poolName(entry) === undefined) };
}

/**
 * The user's own list for work on a real model that they picked, or undefined when omp finds that list by itself.
 * It does not when a list of the advisor reaches the work, or when the list's role names a Pool, which omp tries first.
 */
export function pickedList(work: Lookup): readonly string[] | undefined {
	const chains = userLists(work.settings);
	const own = find(chains, work, true);
	const selectors = own?.selectors.filter(entry => poolName(entry) === undefined || chains[own.key]?.includes(entry)) ?? [];
	// On omp 19.9.1, a subagent reads through to the parent's live settings even after installing its own role.
	// Give it its own model key before another refusal can change what it sees.
	if (work.role) return selectors;
	const reached = find(cfgRetryFallbackChains.get(work.settings), work, false);
	return !reached || Bun.deepEquals(selectors, reached.selectors) ? undefined : selectors;
}

export function poolThenOwn(order: readonly Member[], { selectors }: OwnList): string[] {
	const names = order.map(({ model }) => nameOf(model));
	return [...order.map(selectorOf), ...selectors.filter(entry => !names.some(name => selectsModel(entry, name)))];
}

/** omp 19.9.1 copies all visible model keys when it installs the child's role, including on worker threads. */
export function startSubagent(settings: Settings): void {
	const copied = settings.ownOverrideValue(cfgRetryFallbackChains) as RetryFallbackChains | undefined;
	if (copied && Object.keys(copied).some(key => key.startsWith(BEFORE_REFUSAL))) {
		const lists = { ...copied };
		restoreModels(lists, BEFORE_REFUSAL);
		cfgRetryFallbackChains.override(settings, lists);
	}
	const own = OWN_RETURN in cfgRetryFallbackChains.get(settings) ? "cooldown-expiry" : cfgRetryFallbackRevertPolicy.get(settings);
	cfgRetryFallbackRevertPolicy.override(settings, own);
}

export class FallbackLists {
	#advisor: RetryFallbackChains = {};
	#refused: RetryFallbackChains = {};
	#return: RetryFallbackChains = {};
	#spawns: RetryFallbackChains = {};
	#under: RetryFallbackChains | undefined;
	#written: RetryFallbackChains | undefined;
	#policy: { under: "cooldown-expiry" | undefined } | undefined;

	constructor(readonly settings: Settings) {}

	/** Lists for the advisor. They stay in place, because omp announces no refusal of its advisor beforehand. */
	setAdvisor(role: string | undefined, selectors: readonly string[] = [], own?: OwnList, model = role): void {
		if (role === undefined) this.#advisor = {};
		else {
			const under = userLists(this.settings);
			// omp 19.9.1 walks the original chain first, then the current model's. A role chain always starts with
			// its assigned model, so only the current model's key can put that model back among the candidates.
			const chain = model && model !== role ? [model] : [...selectors];
			this.#advisor = { advisor: chain, [OWN_ROLE]: under.advisor ?? under.default ?? [] };
			if (own?.forModel) replaceModel(this.#advisor, under, OWN_MODEL, role, chain);
			if (model && model !== role) replaceModel(this.#advisor, under, OWN_MODEL, model, selectors);
		}
		this.#write();
	}

	setRefused(model: Model, selectors: readonly string[]): void {
		const name = nameOf(model);
		const under = { ...cfgRetryFallbackChains.get(this.settings) };
		restoreModels(under, BEFORE_REFUSAL);
		this.#refused = {};
		replaceModel(this.#refused, under, BEFORE_REFUSAL, name, selectors);
		for (const key of Object.keys(under)) {
			if (key !== name && selectsModel(key, name)) replaceModel(this.#refused, under, BEFORE_REFUSAL, key, selectors);
		}
		this.#write();
	}

	setSpawn(id: string, spawn: PoolWork | undefined): void {
		const prefix = spawnKey(id);
		const spawns = Object.entries(this.#spawns).filter(([key]) => !key.startsWith(prefix));
		if (spawn) spawns.push([prefix + encodeURIComponent(spawn.pool), [...spawn.selectors]]);
		this.#spawns = Object.fromEntries(spawns.slice(-MAX_SPAWNS));
		this.#write();
	}

	clearSpawns(): void {
		this.#spawns = {};
		this.#write();
	}

	clearRefused(): void {
		this.#refused = {};
		this.#write();
	}

	blockReturn(on: boolean): void {
		if (on === (this.#policy !== undefined)) return;
		if (on) {
			if (cfgRetryFallbackRevertPolicy.get(this.settings) === "never") return;
			this.#policy = { under: this.settings.ownOverrideValue(cfgRetryFallbackRevertPolicy) as "cooldown-expiry" | undefined };
			this.#return = { [OWN_RETURN]: [] };
			this.#write();
			cfgRetryFallbackRevertPolicy.override(this.settings, "never");
			return;
		}
		const under = this.#policy?.under;
		this.#policy = undefined;
		if (under === undefined) cfgRetryFallbackRevertPolicy.clearOverride(this.settings);
		else cfgRetryFallbackRevertPolicy.override(this.settings, under);
		this.#return = {};
		this.#write();
	}

	#write(): void {
		const live = this.settings.ownOverrideValue(cfgRetryFallbackChains) as RetryFallbackChains | undefined;
		// Anything else in memory came from omp or the user, and stays under ours.
		if (!this.#written || !Bun.deepEquals(live, this.#written)) this.#under = live;
		const lists = { ...this.#spawns, ...this.#advisor, ...this.#return, ...this.#refused };
		if (Object.keys(lists).length > 0) {
			const next = { ...this.#under, ...lists };
			if (Bun.deepEquals(live, next)) return;
			this.#written = next;
			cfgRetryFallbackChains.override(this.settings, next);
		} else if (this.#written) {
			this.#written = undefined;
			if (this.#under) cfgRetryFallbackChains.override(this.settings, this.#under);
			else cfgRetryFallbackChains.clearOverride(this.settings);
		}
	}
}

/** The chat and its advisor write the same settings, so they share one set of lists. */
export function sharedFallbackLists() {
	const shared = new WeakMap<Settings, FallbackLists>();
	return (settings: Settings): FallbackLists => {
		let lists = shared.get(settings);
		if (!lists) shared.set(settings, (lists = new FallbackLists(settings)));
		return lists;
	};
}
export type SharedFallbackLists = ReturnType<typeof sharedFallbackLists>;

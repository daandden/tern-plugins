import {
	claudeRankingStrategy,
	codexRankingStrategy,
	type CredentialRankingStrategy,
	type Model,
	resolveUsedFraction,
	type UsageLimit,
	type UsageReport,
} from "@oh-my-pi/pi-ai";
import type { ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import { disabledProviderIds, resolveModelOverride } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { MAX_THINKING_SUFFIX_OPTIONS, splitThinkingSuffix } from "@oh-my-pi/pi-coding-agent/config/model-selector";
import { logger } from "@oh-my-pi/pi-utils";
import { nameOf } from "./pool-chat";
import type { Pool } from "./pool-file";

const HOUR_MS = 3_600_000;
const WEEK_MS = 168 * HOUR_MS;
/** From this share of its short window on, omp ranks an account after cooler ones; so does the Balancer. */
const HOT_FRACTION = 0.85;
/** How long a limit without a reset time keeps a Plan out. omp fetches usage again after five minutes. */
const REFUSED_MS = 5 * 60_000;
const USAGE_TIMEOUT_MS = 5000;
const MAX_HELD = 500;

const STRATEGIES: Record<string, CredentialRankingStrategy> = {
	anthropic: claudeRankingStrategy,
	"openai-codex": codexRankingStrategy,
};

export type PoolLevel = ReturnType<typeof resolveModelOverride>["thinkingLevel"];

export interface Plan {
	readonly provider: string;
	readonly credentialId: number;
}

export interface Choice {
	readonly model: Model;
	readonly level: PoolLevel;
	readonly plan: Plan | undefined;
	readonly reason: string;
}

export interface Member {
	readonly model: Model;
	readonly level: PoolLevel;
}

export const selectorOf = ({ model, level }: Member) => (level ? `${nameOf(model)}:${level}` : nameOf(model));

export interface Refusal {
	readonly refused: "mistake" | "empty";
	readonly message: string;
}

export interface Need {
	readonly session?: string;
	readonly contextTokens?: number;
	readonly reads?: (model: Model) => boolean;
	readonly tried?: ReadonlySet<string>;
	readonly signal?: AbortSignal;
}

interface Candidate extends Choice {
	readonly key: string;
	readonly rate: number | undefined;
	readonly hot: boolean;
	readonly fetchedAt: number;
}

interface Ledger {
	picks: { key: string; at: number }[];
	refused: Map<string, number>;
}

interface Held {
	readonly pool: string;
	readonly choice: Choice;
	readonly key: string;
}

const LEDGER = Symbol.for("omp-tools.pool-ledger");
/** Each load of the plugin makes its own Balancer, and the newest load answers every helper, so their choices are shared. */
const HELD = Symbol.for("omp-tools.pool-held");

function ledger(): Ledger {
	const shared = globalThis as { [LEDGER]?: Ledger };
	return (shared[LEDGER] ??= { picks: [], refused: new Map() });
}

function heldChoices(): Map<string, Held> {
	const shared = globalThis as { [HELD]?: Map<string, Held> };
	return (shared[HELD] ??= new Map());
}

function windows(report: UsageReport, modelId: string): { short?: UsageLimit; week?: UsageLimit } {
	const strategy = STRATEGIES[report.provider];
	if (strategy) {
		const { primary, secondary } = strategy.findWindowLimits(report, { modelId });
		return { short: primary, week: secondary };
	}
	const limits = report.limits.filter(({ scope }) => scope.tier === undefined && (scope.modelId === undefined || scope.modelId === modelId));
	return {
		short: limits.find(limit => (limit.window?.durationMs ?? WEEK_MS) <= 24 * HOUR_MS),
		week: limits.find(limit => (limit.window?.durationMs ?? 0) >= 5 * 24 * HOUR_MS),
	};
}

function left(limit: UsageLimit, fetchedAt: number, now: number): { share: number; hours: number } | undefined {
	const used = resolveUsedFraction(limit);
	if (used === undefined) return undefined;
	const { resetsAt, durationMs = WEEK_MS } = limit.window ?? {};
	if (resetsAt === undefined) return { share: Math.max(0, 1 - used), hours: durationMs / HOUR_MS };
	if (resetsAt <= now && fetchedAt < resetsAt) return { share: 1, hours: durationMs / HOUR_MS };
	return { share: Math.max(0, 1 - used), hours: Math.max(resetsAt - now, 60_000) / HOUR_MS };
}

const accountKey = (provider: string, credentialId: number) => `${provider}#${credentialId}`;

/** A Claude limit on Fable leaves the account's Opus and Sonnet usable. omp 19.9.1's ranking names such a part of an account. */
const limitKey = (account: string, { provider, id }: Model) => {
	const scope = STRATEGIES[provider]?.blockScope?.({ modelId: id });
	return scope ? `${account}|${scope}` : account;
};

const hoursText = (hours: number) => (hours < 10 ? hours.toFixed(1) : String(Math.round(hours)));

/** Points a session at an account the way omp's own choice does, so omp can still leave it. */
export function pinAccount(registry: ModelRegistry, session: string, { provider, credentialId }: Plan): void {
	registry.authStorage.sessions.pin(provider, session, credentialId, { restoredAtMs: Date.now() });
}

export class PoolBalancer {
	readonly #held = heldChoices();

	constructor(readonly pools: readonly Pool[], public settings?: Settings) {}

	async choose(registry: ModelRegistry, name: string, need: Need): Promise<Choice | Refusal> {
		const members = this.#read(registry, name);
		if ("refused" in members) return members;
		const usable = members.filter(({ model }) => fits(model, need) && need.reads?.(model) !== false && !need.tried?.has(nameOf(model)));
		const held = need.session === undefined ? undefined : this.#held.get(need.session);
		if (held?.pool === name && usable.some(member => selectorOf(member) === selectorOf(held.choice))) return held.choice;
		const [best] = this.#rank(await this.#gather(registry, usable, need));
		if (!best) return { refused: "empty", message: `Pool ${name}: usage limit reached on every Plan it can use` };

		const { key, model, level, plan, reason } = best;
		const choice: Choice = { model, level, plan, reason };
		const { picks } = ledger();
		picks.push({ key, at: Date.now() });
		if (picks.length > 1000) picks.splice(0, 500);
		if (need.session !== undefined) {
			if (this.#held.size >= MAX_HELD) this.#held.delete(this.#held.keys().next().value!);
			this.#held.set(need.session, { pool: name, choice, key });
		}
		return choice;
	}

	async rankAll(registry: ModelRegistry, name: string, need: Need): Promise<Member[]> {
		const members = this.members(registry, name).filter(({ model }) => fits(model, need));
		// The only other model needs no rank, so the caller does not wait for usage reports.
		const ranked = members.length > 2 ? this.#rank(await this.#gather(registry, members, need)) : [];
		const place = ({ model }: Member) => {
			const index = ranked.findIndex(candidate => candidate.model === model);
			return (index < 0 ? ranked.length : index) + (need.reads?.(model) === false ? ranked.length + 1 : 0);
		};
		return members.toSorted((a, b) => place(a) - place(b));
	}

	async #gather(registry: ModelRegistry, members: readonly Member[], need: Need): Promise<Candidate[]> {
		const now = Date.now();
		const { refused } = ledger();
		for (const [key, until] of refused) if (until <= now) refused.delete(key);
		return (await Promise.all(members.map(({ model, level }) => this.#candidates(registry, model, level, need, now)))).flat();
	}

	#rank(candidates: readonly Candidate[]): Candidate[] {
		const { picks } = ledger();
		const score = (candidate: Candidate) => {
			if (candidate.rate === undefined) return 0;
			const recent = picks.filter(pick => pick.key === candidate.key && pick.at >= candidate.fetchedAt).length;
			return candidate.rate / (1 + recent);
		};
		const tier = (candidate: Candidate) => (candidate.rate === undefined ? 2 : candidate.hot ? 1 : 0);
		return candidates
			.map(candidate => ({ candidate, tier: tier(candidate), score: score(candidate) }))
			.sort((a, b) => a.tier - b.tier || b.score - a.score)
			.map(({ candidate }) => candidate);
	}

	has(name: string): boolean {
		return this.pools.some(pool => pool.name === name);
	}

	mistake(registry: ModelRegistry, name: string): string | undefined {
		const members = this.#read(registry, name);
		return "refused" in members ? members.message : undefined;
	}

	members(registry: ModelRegistry, name: string): Member[] {
		const members = this.#read(registry, name);
		return "refused" in members ? [] : members;
	}

	#read(registry: ModelRegistry, name: string): Member[] | Refusal {
		const pool = this.pools.find(entry => entry.name === name);
		if (!pool) return { refused: "mistake", message: `Pool ${name} is not in pools.yml` };
		if ("mistake" in pool) return { refused: "mistake", message: `Pool ${name}: ${pool.mistake}` };
		const members: Member[] = [];
		for (const selector of pool.selectors) {
			const { model, thinkingLevel } = resolveModelOverride([selector], registry, undefined, { exactOnly: true });
			if (model) {
				if (this.serves(model)) members.push({ model, level: thinkingLevel });
			} else if (!isUnavailable(registry, selector)) {
				return { refused: "mistake", message: `Pool ${name}: ${selector} is not a model and thinking level that omp knows` };
			}
		}
		return members;
	}

	/** Whether its provider is turned on. */
	serves({ provider }: Model): boolean {
		return !disabledProviderIds(this.settings).has(provider);
	}

	entry(registry: ModelRegistry, name: string, model: string | undefined): Choice | undefined {
		const member = this.members(registry, name).find(entry => nameOf(entry.model) === model);
		return member && { ...member, plan: undefined, reason: "it holds the cache" };
	}

	release(session: string): void {
		this.#held.delete(session);
	}

	/** omp 19.9.1's health check knows when a limit ends that names its reset. This keeps only the others. */
	refuse(registry: ModelRegistry, session: string): void {
		const held = this.#held.get(session);
		this.release(session);
		if (!held) return;
		const { provider, id } = held.choice.model;
		const blocks = registry.authStorage.limits.credentialBlocks(provider, session, id).filter(block => block.blockedUntilMs !== undefined);
		const keys = blocks.length === 0 ? [held.key] : blocks.filter(block => !block.providerTimed).map(block => accountKey(provider, block.credentialId));
		for (const key of keys) ledger().refused.set(limitKey(key, held.choice.model), Date.now() + REFUSED_MS);
	}

	async #candidates(registry: ModelRegistry, model: Model, level: PoolLevel, need: Need, now: number): Promise<Candidate[]> {
		const { provider, id: modelId, baseUrl } = model;
		const { health, usage } = registry.authStorage;
		const unknown: Candidate = {
			model, level, plan: undefined, key: nameOf(model), rate: undefined, hot: false, fetchedAt: 0,
			reason: "its usage is unknown",
		};
		const { refused } = ledger();
		const isRefused = (account: string) => refused.has(account) || refused.has(limitKey(account, model));
		if (isRefused(unknown.key)) return [];
		const signal = AbortSignal.any([AbortSignal.timeout(USAGE_TIMEOUT_MS), ...(need.signal ? [need.signal] : [])]);
		try {
			// Health answers from the usage that omp 19.9.1 already has, so the reports come first.
			const reports = await usage.reports({ provider, signal, baseUrlResolver: name => registry.getProviderBaseUrl(name) });
			const { accounts } = await health.model(provider, { modelId, baseUrl, reserveFraction: 0, signal });
			if (accounts.length === 0) return [unknown];
			const usable = accounts.filter(account => account.state !== "depleted" && !isRefused(accountKey(provider, account.credentialId)));
			const measured = usable.flatMap((account): Candidate[] => {
				const report = reports?.find(entry => credentialIds(entry).includes(account.credentialId));
				if (!report) return [];
				const { short, week } = windows(report, modelId);
				const weekly = week && left(week, report.fetchedAt, now);
				if (!weekly) return [];
				const shortLeft = short && left(short, report.fetchedAt, now);
				return [{
					model, level, plan: { provider, credentialId: account.credentialId },
					key: accountKey(provider, account.credentialId),
					rate: weekly.share / weekly.hours,
					hot: shortLeft !== undefined && 1 - shortLeft.share >= HOT_FRACTION,
					fetchedAt: report.fetchedAt,
					reason: `${Math.round(weekly.share * 100)}% of its week left, reset in ${hoursText(weekly.hours)} h`,
				}];
			});
			return measured.length < usable.length ? [...measured, unknown] : measured;
		} catch (error) {
			if (need.signal?.aborted) throw error;
			logger.debug("omp-tools pools: usage unavailable", { provider, error: String(error) });
			return [unknown];
		}
	}
}

const fits = (model: Model, need: Need) => (need.contextTokens ?? 0) < (model.contextWindow ?? Number.POSITIVE_INFINITY);

/** The stored logins a report speaks for; omp merges the reports of one account. */
function credentialIds(report: UsageReport): readonly unknown[] {
	const { credentialId, credentialIds } = report.metadata ?? {};
	return Array.isArray(credentialIds) ? credentialIds : [credentialId];
}

/** omp's model list leaves out providers that are signed out or disabled, and `find` leaves out the disabled ones too. */
function isUnavailable(registry: ModelRegistry, selector: string): boolean {
	return [selector, splitThinkingSuffix(selector, -1, MAX_THINKING_SUFFIX_OPTIONS).base].some(name => {
		const slash = name.indexOf("/");
		const provider = name.slice(0, slash);
		const id = name.slice(slash + 1);
		return registry.find(provider, id) !== undefined || registry.getProviderModels(provider).some(model => model.id === id);
	});
}

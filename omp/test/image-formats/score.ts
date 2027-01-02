import type { Question } from "./cases";

export interface Reply {
	image: string;
	version: string;
	model: string;
	pass: number;
	kind: "reply" | "failed";
	text?: string;
	error?: string;
	/** Input tokens that the provider reports, cached ones included. */
	input?: number;
	output?: number;
}

export const keyOf = ({ image, version, model, pass }: Pick<Reply, "image" | "version" | "model" | "pass">) => [image, version, model, pass].join(" ");

const plain = (answer: string) => answer.toUpperCase().replace(/[^A-Z0-9+.&]/g, "").replace(/\.$/, "");

/** The answers of a reply, by question id. A reply that holds no JSON object answers nothing. */
export function readAnswers(text: string): Record<string, string> {
	const found = /\{[\s\S]*\}/.exec(text)?.[0];
	if (!found) return {};
	try {
		return Object.fromEntries(Object.entries(JSON.parse(found) as Record<string, unknown>).map(([id, answer]) => [id, String(answer)]));
	} catch {
		return {};
	}
}

export const isRight = ({ answer, accept = [] }: Question, given: string | undefined) =>
	given !== undefined && [answer, ...accept].some(right => plain(right) === plain(given));

/** Right answers of one version on one model, for one kind of image. */
export interface Score {
	passes: number[];
	right: number;
	asked: number;
}

/**
 * The version an image kind gets: the smallest whose right answers are, on each model alone, no fewer than the baseline's.
 * The baseline itself stays when the model fails most of its questions, because such questions cannot show a loss.
 */
export function choose({ baseline, models, scores, bytes }: {
	baseline: string;
	models: readonly string[];
	scores: ReadonlyMap<string, ReadonlyMap<string, Score>>;
	bytes: ReadonlyMap<string, number>;
}): { version: string; reason: string } {
	const of = (version: string, model: string) => scores.get(version)!.get(model)!;
	const blind = models.find(model => of(baseline, model).right * 2 < of(baseline, model).asked);
	if (blind) return { version: baseline, reason: `${blind} fails most questions on ${baseline}` };
	const fit = [...scores.keys()].filter(version => models.every(model => of(version, model).right >= of(baseline, model).right));
	const version = fit.sort((a, b) => bytes.get(a)! - bytes.get(b)!)[0]!;
	return { version, reason: version === baseline ? "no smaller version keeps every right answer" : `${fit.length - 1} other versions keep the right answers, and this one is the smallest` };
}

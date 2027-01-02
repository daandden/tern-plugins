/** `bun test/image-formats/report.ts <image folder> <run folder>` scores the replies and prints the tables of the research note. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MODELS, PASSES, readReplies } from "./ask-models";
import { KINDS, type Kind, type Question } from "./cases";
import type { TestImage } from "./make-images";
import { choose, isRight, keyOf, readAnswers, type Reply, type Score } from "./score";
import { BASELINE, type Encoded, TESTED } from "./versions";

const ABOUT = ["text", "edge", "color"] as const;
const mean = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length;
const row = (cells: readonly (string | number)[]) => `| ${cells.join(" | ")} |`;
const table = (head: readonly string[], rows: readonly (readonly (string | number)[])[]) => [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");

export function report(images: readonly TestImage[], encoded: readonly Encoded[], replies: readonly Reply[]): string {
	const good = new Map(replies.filter(reply => reply.kind === "reply").map(reply => [keyOf(reply), reply]));
	const missing = images.length * TESTED.length * MODELS.length * PASSES - good.size;
	const score = (kind: Kind, version: string, model: string, about?: Question["about"]): Score => {
		const passes = Array.from({ length: PASSES }, (_, at) => images.filter(image => image.kind === kind).reduce((right, image) => {
			const answers = readAnswers(good.get(keyOf({ image: image.id, version, model, pass: at + 1 }))?.text ?? "");
			return right + image.questions.filter(question => (!about || question.about === about) && isRight(question, answers[question.id])).length;
		}, 0));
		const perPass = images.filter(image => image.kind === kind).flatMap(image => image.questions).filter(question => !about || question.about === about).length;
		return { passes, right: passes.reduce((total, value) => total + value, 0), asked: perPass * PASSES };
	};
	const size = (kind: Kind, version: string) => mean(encoded.filter(one => one.version === version && images.find(image => image.id === one.image)?.kind === kind).map(one => one.bytes));
	const short = (model: string) => model.slice(model.indexOf("/") + 1);
	const sections = KINDS.map(kind => {
		const scores = new Map(TESTED.map(version => [version, new Map(MODELS.map(model => [model as string, score(kind, version, model)]))]));
		const { version, reason } = choose({ baseline: BASELINE, models: MODELS, scores, bytes: new Map(TESTED.map(version => [version, size(kind, version)])) });
		return `### ${kind}: ${version}\n\n${reason}.\n\n${table(
			["Version", "KB", ...MODELS.flatMap(model => [`${short(model)}, right of ${scores.get(BASELINE)!.get(model)!.asked}`, "by pass", "text, edge, color"])],
			TESTED.map(version => [version, (size(kind, version) / 1000).toFixed(0), ...MODELS.flatMap(model => {
				const { right, passes } = scores.get(version)!.get(model)!;
				return [right, passes.join(", "), ABOUT.map(about => score(kind, version, model, about).right).join(", ")];
			})]),
		)}`;
	});
	const tokens = table(["Version", ...MODELS.map(short)], TESTED.map(version => [version, ...MODELS.map(model => {
		const inputs = [...good.values()].filter(reply => reply.version === version && reply.model === model).map(reply => reply.input!);
		return inputs.length === 0 ? "none" : `${mean(inputs).toFixed(0)} (${Math.min(...inputs)} to ${Math.max(...inputs)})`;
	})]));
	const failed = replies.filter(reply => reply.kind === "failed").length;
	return [`${good.size} replies, ${failed} failed tries, ${missing} missing.`, ...sections, `### Input tokens per request, mean and range\n\n${tokens}`].join("\n\n");
}

if (import.meta.main) {
	const [folder, run] = process.argv.slice(2);
	if (!folder || !run) throw new Error("Name the image folder and the run folder");
	const read = <T>(name: string) => JSON.parse(readFileSync(join(folder, name), "utf8")) as T;
	console.log(report(read<TestImage[]>("cases.json"), read<Encoded[]>("versions.json"), readReplies(join(run, "replies.jsonl"))));
}

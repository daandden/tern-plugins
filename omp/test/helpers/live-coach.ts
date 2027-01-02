import { limitedRun, type LimitedRunOptions } from "./limited-run";

export const liveCoach = (options: LimitedRunOptions) => limitedRun(options, {
	allowance: "coach", variable: "OMP_TOOLS_LIVE_COACH", command: [process.execPath, "test", "test/english-coach.live.test.ts"],
});

if (import.meta.main) {
	const run = process.argv[2];
	if (!run) throw new Error("Name the folder of this run. The approval's requests.json stands beside it.");
	process.exit(await liveCoach({ run }));
}

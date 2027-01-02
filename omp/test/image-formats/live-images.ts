import { join, resolve } from "node:path";
import { limitedRun, type LimitedRunOptions } from "../helpers/limited-run";

/**
 * Asks the real models about the test images, through the proxy that counts requests. A run that starts
 * again sends only what has no reply yet.
 */
export const liveImages = ({ images, most, ...options }: LimitedRunOptions & { images: string; most: number }) => limitedRun(options, {
	allowance: "images", variable: "OMP_TOOLS_LIVE_IMAGES_RUN", extra: { images: resolve(images), most },
	command: [process.execPath, join(import.meta.dir, "ask-models.ts")],
});

if (import.meta.main) {
	const [images, run, most = "Infinity"] = process.argv.slice(2);
	if (!images || !run) throw new Error("Name the image folder and the run folder. The approval's requests.json stands beside the run folder.");
	process.exit(await liveImages({ images, run, most: most === "Infinity" ? Number.MAX_SAFE_INTEGER : Number(most) }));
}

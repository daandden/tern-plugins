import * as fs from "node:fs";

export interface FakeProcess {
	pid: number;
	ppid: number;
	args: string;
	inode?: number;
	/** The executable's path, as `lsof` names it. */
	exe?: string;
}

export interface FakePane {
	pane: number;
	title: string;
	cwd: string;
	sessionFile: string | null;
	working: boolean;
	/** The pane's own program, with its exact argv when Tern reports one other than `args` split at spaces. */
	child: FakeProcess & { argv?: string[] };
	omp?: FakeProcess & { argv: string[] };
	others?: FakeProcess[];
	floating?: boolean;
	/** Tern reports the pane's shell as its foreground, as it does for a `sh -c` that runs omp as a child. */
	shellForeground?: boolean;
}

export interface FakeWorld {
	socket: string;
	daemons: FakeProcess[];
	panes: FakePane[];
	nextPane: number;
	nextPid: number;
	ovnfs: { daemon: string; client: string; restartFails?: boolean } | null;
	pluginDir: string;
	failingPlugins: string[];
	ompHelp: string;
}

if (import.meta.main) {
	const [tool, ...args] = process.argv.slice(2);
	const worldFile = process.env.FAKE_WORLD!;
	const world = JSON.parse(fs.readFileSync(worldFile, "utf8")) as FakeWorld;
	fs.appendFileSync(process.env.FAKE_LOG!, `${JSON.stringify([tool, ...args])}\n`);
	const save = () => fs.writeFileSync(worldFile, JSON.stringify(world));
	const out = (value: unknown) => process.stdout.write(typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
	const fail = (message: string) => {
		process.stderr.write(`${message}\n`);
		process.exit(1);
	};
	const processes = () => [
		...world.daemons,
		...world.panes.flatMap(pane => [pane.child, ...(pane.omp && pane.omp.pid !== pane.child.pid ? [pane.omp] : []), ...(pane.others ?? [])]),
	];
	const paneOf = (id: string) => world.panes.find(pane => pane.pane === Number(id)) ?? fail(`no block ${id}`);

	switch (tool) {
		case "ps":
			out(processes().map(p => `${p.pid} ${p.ppid} ${p.args}\n`).join(""));
			break;
		case "lsof": {
			const pids = args[args.indexOf("-p") + 1]!.split(",").map(Number);
			const found = processes().filter(p => pids.includes(p.pid) && p.inode !== undefined);
			out(found.map(p => `p${p.pid}\nftxt\ni${p.inode}\nn${p.exe ?? `/exe/${p.inode}`}\n`).join(""));
			break;
		}
		case "ovnfs":
			if (!world.ovnfs) fail("ovnfs: daemon not running");
			if (args[0] === "version") out(`ovnfs ${world.ovnfs!.client} go1 darwin/arm64\n`);
			else if (args[0] === "status") out({ build_version: world.ovnfs!.daemon, pid: 7 });
			else if (args[0] === "restart") {
				if (world.ovnfs!.restartFails) fail("ovnfs: restart: mount busy");
				world.ovnfs!.daemon = world.ovnfs!.client;
				save();
			}
			break;
		case "omp":
			out(world.ompHelp);
			break;
		case "tern":
			switch (args[0]) {
				case "inspect":
					out({
						panes: world.panes.map(p => ({ pane: p.pane, title: p.title, cwd: p.cwd, omp_session_file: p.sessionFile, working: p.working, quiet_ms: 1000 })),
					});
					break;
				case "process": {
					const pane = paneOf(args[1]!);
					const childArgv = pane.child.argv ?? pane.child.args.split(" ");
					const foreground = pane.omp && !pane.shellForeground ? pane.omp : { pid: pane.child.pid, argv: childArgv };
					out({ pane: pane.pane, child: { pid: pane.child.pid, argv: childArgv }, foreground: { pid: foreground.pid, argv: foreground.argv } });
					break;
				}
				case "ls":
					out({
						sessions: [{
							id: 1,
							tabs: world.panes.map(p => ({ id: p.pane + 100000, blocks: [{ id: p.pane }], splits: p.floating ? null : { Leaf: p.pane } })),
						}],
					});
					break;
				case "split": {
					paneOf(args[1]!);
					const current = world.daemons.at(-1)!;
					const id = world.nextPane++;
					const pid = world.nextPid++;
					world.panes.push({
						pane: id,
						title: "omp",
						cwd: args[args.indexOf("--cwd") + 1]!,
						sessionFile: null,
						working: false,
						child: { pid, ppid: current.pid, args: args.slice(args.indexOf("--") + 1).join(" "), argv: args.slice(args.indexOf("--") + 1) },
					});
					save();
					out({ session: 1, tab: 1, block: id });
					break;
				}
				case "close":
					world.panes = world.panes.filter(p => p !== paneOf(args[1]!));
					save();
					break;
				case "plugin":
					if (args[1] === "dir") out(`${world.pluginDir}\n`);
					else if (args[1] === "reload") {
						if (world.failingPlugins.includes(args[2]!)) {
							out(`${args[2]} 0.1.0 ${args[2]} — window  failed: boom\n`);
							process.exit(1);
						}
						out(`${args[2]} 0.1.0 ${args[2]} — window  ready\n`);
					}
					break;
				default:
					fail(`fake tern: unknown command ${args[0]}`);
			}
			break;
		default:
			fail(`fake host: unknown tool ${tool}`);
	}
}

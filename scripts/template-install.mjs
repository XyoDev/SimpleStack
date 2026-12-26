#!/usr/bin/env node
// Reinstalls template/'s npm packages so they pick up this checkout's current
// simplestack. The template depends on it through file: paths with
// install-links (a copy, not a symlink), and npm keeps an existing copy of
// the same version, so the old copy is removed first.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const template = fileURLToPath(new URL("../template/", import.meta.url));
const ci = process.argv.includes("--ci");

for (const dir of [".", "frontend", "infra"]) {
	const cwd = path.join(template, dir);
	fs.rmSync(path.join(cwd, "node_modules", "simplestack"), {
		recursive: true,
		force: true,
	});
	console.log(`template/${dir}: npm ${ci ? "ci" : "install"}`);
	const r = spawnSync(
		"npm",
		[ci ? "ci" : "install", "--no-audit", "--no-fund"],
		{
			cwd,
			stdio: "inherit",
			// npm is npm.cmd on Windows, which needs a shell to run.
			shell: process.platform === "win32",
		},
	);
	if (r.status !== 0) process.exit(r.status ?? 1);
}

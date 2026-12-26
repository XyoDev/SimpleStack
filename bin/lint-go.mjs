#!/usr/bin/env node
// simplestack-lint-go [dir]: lints a Go module (default: backend/ under the
// current directory). Fails if any file needs gofmt, then runs `go vet`.
// A Node script rather than shell so `npm run lint` works the same on
// Windows (cmd.exe) and in CI.
import { spawnSync } from "node:child_process";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? "backend");
const label = path.relative(process.cwd(), dir).replaceAll("\\", "/") || ".";

function run(cmd, args) {
	const r = spawnSync(cmd, args, {
		cwd: dir,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "inherit"],
	});
	if (r.error) {
		console.error(`lint-go: could not run ${cmd}: ${r.error.message}`);
		process.exit(1);
	}
	return r;
}

const fmt = run("gofmt", ["-l", "."]);
if (fmt.status !== 0) process.exit(fmt.status ?? 1);
const unformatted = fmt.stdout
	.split(/\r?\n/)
	.filter(Boolean)
	.map((f) => f.replaceAll("\\", "/"));
if (unformatted.length > 0) {
	console.error(`These files need gofmt (run: gofmt -w ${label}):`);
	for (const f of unformatted) console.error(`  ${label}/${f}`);
	process.exit(1);
}

const vet = run("go", ["vet", "./..."]);
process.stdout.write(vet.stdout);
process.exit(vet.status ?? 1);

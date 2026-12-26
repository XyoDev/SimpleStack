#!/usr/bin/env node
// simplestack-dev: runs the app locally: the Go API on :8080 (with
// env/local.env) and the Vite dev server on :5173, which proxies /api to it.
// Output from each is prefixed with [backend] or [frontend]. Ctrl+C stops
// both, and if either one exits the other is stopped too, so a failed backend
// start doesn't leave a frontend whose API calls all fail.
//
// Run from the repo root (`npm run dev` does): it expects backend/,
// frontend/ and env/local.env there. A Node script rather than `a & b` so it
// works the same in cmd.exe, PowerShell and bash.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const root = process.cwd() + path.sep;
const isWindows = process.platform === "win32";

const viteBin = `${root}frontend/node_modules/vite/bin/vite.js`;
if (!existsSync(viteBin)) {
	console.error(
		"dev: frontend dependencies are missing. Run `npm ci` in frontend/ first.",
	);
	process.exit(1);
}
if (!existsSync(`${root}env/local.env`)) {
	console.error(
		"dev: env/local.env is missing. See the README's Local development section.",
	);
	process.exit(1);
}

const services = [
	{
		name: "backend",
		color: 36, // cyan
		cmd: "go",
		args: ["run", "./cmd/server", "-env", "../env/local.env"],
		cwd: `${root}backend`,
	},
	{
		name: "frontend",
		color: 35, // magenta
		cmd: process.execPath,
		args: [viteBin],
		cwd: `${root}frontend`,
	},
];

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const children = [];
let stopping = false;
let exitCode = 0;

function prefix(service) {
	const label = `[${service.name}]`.padEnd(11);
	return useColor ? `\x1b[${service.color}m${label}\x1b[0m` : label;
}

// Writes a child's output line by line, each line prefixed with its name.
function pipe(stream, out, tag) {
	let pending = "";
	stream.setEncoding("utf8");
	stream.on("data", (chunk) => {
		const lines = (pending + chunk).split(/\r?\n/);
		pending = lines.pop();
		for (const line of lines) out.write(`${tag} ${line}\n`);
	});
	stream.on("end", () => {
		if (pending) out.write(`${tag} ${pending}\n`);
	});
}

// `go run` builds a binary and runs it as its own child, so stopping only the
// `go` process would leave the server holding port 8080. Stop the whole tree.
function kill(child) {
	if (child.exitCode !== null || child.signalCode !== null) return;
	if (isWindows) {
		spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
			stdio: "ignore",
		});
	} else {
		try {
			process.kill(-child.pid, "SIGTERM"); // the child's process group
		} catch {
			child.kill("SIGTERM");
		}
	}
}

function stopAll(code) {
	if (stopping) return;
	stopping = true;
	exitCode = code;
	for (const child of children) kill(child);
}

for (const service of services) {
	const tag = prefix(service);
	const child = spawn(service.cmd, service.args, {
		cwd: service.cwd,
		stdio: ["ignore", "pipe", "pipe"],
		detached: !isWindows, // own process group, so kill() reaches grandchildren
		env: { ...process.env, FORCE_COLOR: useColor ? "1" : "0" },
	});
	children.push(child);
	pipe(child.stdout, process.stdout, tag);
	pipe(child.stderr, process.stderr, tag);
	child.on("error", (err) => {
		console.error(`${tag} could not start ${service.cmd}: ${err.message}`);
		stopAll(1);
	});
	child.on("exit", (code, signal) => {
		if (!stopping) {
			console.error(
				`${tag} exited (${signal ?? `code ${code}`}); stopping the others.`,
			);
			stopAll(code || 1);
		}
		if (
			children.every((c) => c.exitCode !== null || c.signalCode !== null)
		) {
			process.exit(exitCode);
		}
	});
}

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => stopAll(0));
}

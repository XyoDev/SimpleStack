#!/usr/bin/env node
// Creates a new project from template/, wired to a released SimpleStack.
//
//   node scripts/create.mjs <dir> --name MyApp [--module github.com/me/myapp] [--ref v0.1.0]
//
//   --name    APP_NAME: stack names, page title, package names (lowercased).
//   --module  Go module path prefix; the backend is <module>/backend.
//             Default example.com/<name, lowercase>.
//   --ref     SimpleStack release to depend on (npm package, Go module and
//             reusable workflows). Default: this checkout's package.json
//             version, as v<version>.
//
// The new project's dependencies are not installed: the script prints the
// commands to run next.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const templateDir = path.join(repoRoot, "template");
const pkg = JSON.parse(
	fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
);

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		name: { type: "string" },
		module: { type: "string" },
		ref: { type: "string" },
	},
});

function fail(msg) {
	console.error(`create: ${msg}`);
	console.error(
		"usage: node scripts/create.mjs <dir> --name MyApp [--module github.com/me/myapp] [--ref v0.1.0]",
	);
	process.exit(1);
}

const [target] = positionals;
if (!target) fail("missing target directory");
const name = values.name ?? "";
if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name))
	fail("--name must be letters, digits and dashes, starting with a letter");
const slug = name.toLowerCase();
const goModule = (values.module ?? `example.com/${slug}`).replace(/\/$/, "");
if (!/^[a-z0-9.-]+(\/[A-Za-z0-9._~-]+)*$/.test(goModule))
	fail(`--module ${goModule} is not a valid Go module path`);
const ref = values.ref ?? `v${pkg.version}`;
if (!/^[A-Za-z0-9._/-]+$/.test(ref)) fail(`--ref ${ref} is not a valid ref`);
// Go tags a module in a subdirectory as go/vX.Y.Z; its version is vX.Y.Z.
const goVersion = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(ref) ? ref : null;

const dest = path.resolve(target);
if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0)
	fail(`${dest} exists and is not empty`);

// Never copied: installs, builds, lockfiles (they point at the local
// checkout), local data and settings.
const SKIP_DIRS = new Set(["node_modules", "dist", "cdk.out", "coverage"]);
const SKIP_FILES = [
	/^package-lock\.json$/,
	/\.db(-shm|-wal)?$/,
	/^local\.env$/,
	/^cdk\.context\.json$/,
	/\.tsbuildinfo$/,
];

const NPM_DEP = `github:XyoDev/SimpleStack#${ref}`;
// SimpleStack's own exports that contain "SimpleApp": renaming them would
// import names the library doesn't have (createMyApp in place of
// createSimpleApp).
const LIBRARY_NAMES = ["createSimpleApp", "SimpleAppOptions"];
// Split on them (the capture keeps them, at odd indices) and rename the rest.
const LIBRARY_NAME = new RegExp(`\\b(${LIBRARY_NAMES.join("|")})\\b`);
function renameApp(text) {
	return text
		.split(LIBRARY_NAME)
		.map((part, i) =>
			i % 2
				? part
				: part
						.replaceAll("SimpleApp", name)
						.replaceAll("simpleapp", slug),
		)
		.join("");
}
function rewrite(rel, text) {
	let out = renameApp(
		text.replaceAll("example.com/simpleapp/backend", `${goModule}/backend`),
	)
		.replace(/"simplestack": "file:[./]+"/g, `"simplestack": "${NPM_DEP}"`)
		.replace(
			/(XyoDev\/SimpleStack\/\.github\/workflows\/[\w.-]+@)[\w./-]+/g,
			`$1${ref}`,
		);
	if (rel === path.join("backend", "go.mod")) {
		out = out
			.replace(
				/\n\/\/ Inside the SimpleStack repo[^\n]*\n\/\/[^\n]*\n/,
				"\n",
			)
			.replace(
				/^replace github\.com\/XyoDev\/SimpleStack\/go => .*\n\n?/m,
				"",
			)
			// A tag is pinned here. For a branch or commit there is no version
			// to write (Go would need its pseudo-version), so the requirement
			// is dropped and the printed `go get ...@<ref>` adds it.
			.replace(
				/\n\tgithub\.com\/XyoDev\/SimpleStack\/go v0\.0\.0\n/,
				goVersion
					? `\n\tgithub.com/XyoDev/SimpleStack/go ${goVersion}\n`
					: "\n",
			);
	}
	return out;
}

let files = 0;
function copy(from, to, rel = "") {
	fs.mkdirSync(to, { recursive: true });
	for (const e of fs.readdirSync(from, { withFileTypes: true })) {
		const r = path.join(rel, e.name);
		if (e.isDirectory()) {
			if (!SKIP_DIRS.has(e.name))
				copy(path.join(from, e.name), path.join(to, e.name), r);
			continue;
		}
		if (SKIP_FILES.some((re) => re.test(e.name))) continue;
		const buf = fs.readFileSync(path.join(from, e.name));
		// go.sum: drop it, `go mod tidy` rebuilds it for the released module.
		if (r === path.join("backend", "go.sum")) continue;
		const isText = !buf.includes(0);
		fs.writeFileSync(
			path.join(to, e.name),
			isText ? rewrite(r, buf.toString("utf8")) : buf,
		);
		files++;
	}
}

copy(templateDir, dest);

console.log(`Created ${name} in ${dest} (${files} files), on SimpleStack ${ref}.

Next:
  cd ${path.relative(process.cwd(), dest) || "."}
  git init
  npm install && cd frontend && npm install && cd ../infra && npm install && cd ..
  cd backend && go get github.com/XyoDev/SimpleStack/go@${ref} && go mod tidy && cd ..
  cp env/local.env.example env/local.env

Then follow README.md: first deploy, then \`npm run dev\`.`);

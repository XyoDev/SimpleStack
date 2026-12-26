import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import type * as s3assets from "aws-cdk-lib/aws-s3-assets";

/**
 * Builds Go binaries from a Go module directory (backend/) as CDK asset bundling.
 *
 * Uses the local Go toolchain when `go` is on PATH (CI: actions/setup-go),
 * otherwise falls back to the official golang image in Docker. Both paths run
 * the same build spec, so outputs are identical.
 *
 * The asset hash is a fingerprint of the Go sources plus the build spec, so an
 * unchanged backend produces the same asset and CloudFormation skips the
 * Lambda / S3 update. The version string stamped into the binary is NOT part
 * of the hash, for the same reason.
 */

/**
 * Version and BuildTime are stamped into this package (the shared Go module's
 * version package), so every app built with SimpleStack reports them the
 * same way at GET /api/health.
 */
export const VERSION_PKG = "github.com/XyoDev/SimpleStack/go/version";
const GO_IMAGE = "public.ecr.aws/docker/library/golang:1.26";
const SOURCE_EXCLUDES = ["dist", "*.db", "*.db-*", "*_test.go", ".git"];

export interface GoBinary {
	/** Package to build, relative to backend/ (e.g. ./cmd/lambda). */
	pkg: string;
	goarch: "amd64" | "arm64";
	/** Output path inside the asset dir. */
	out: string;
	tags?: string[];
	/**
	 * Wrap the binary into this zip (via `go tool build-lambda-zip`, which sets
	 * the exec bit even on Windows) and drop the raw binary. A lone zip in the
	 * bundling output is used by CDK as the Lambda code as-is.
	 */
	lambdaZip?: string;
}

export interface GoAssetSpec {
	/** The Go module to build from (the directory holding go.mod). */
	backendDir: string;
	binaries: GoBinary[];
	version: string;
	/**
	 * Optional manifest for the local-server updater: written to each path in
	 * `manifestPaths` with { version, buildTime, binaries: { <arch>: { key, sha256 } } }.
	 * `keyPrefix` is prepended to each binary's `out` to form its S3 key.
	 */
	manifest?: { manifestPaths: string[]; keyPrefix: string };
}

export function goAssetOptions(spec: GoAssetSpec): s3assets.AssetOptions {
	const sourceHash = cdk.FileSystem.fingerprint(spec.backendDir, {
		exclude: SOURCE_EXCLUDES,
	});
	const specHash = crypto
		.createHash("sha256")
		.update(
			JSON.stringify({
				binaries: spec.binaries,
				manifest: spec.manifest,
			}),
		)
		.digest("hex");

	return {
		assetHashType: cdk.AssetHashType.CUSTOM,
		assetHash: `${sourceHash}-${specHash.slice(0, 16)}`,
		bundling: {
			image: cdk.DockerImage.fromRegistry(GO_IMAGE),
			command: ["bash", "-c", dockerScript(spec)],
			environment: {
				CGO_ENABLED: "0",
				GOOS: "linux",
				GOCACHE: "/tmp/go-cache",
				GOPATH: "/tmp/go",
				GOTOOLCHAIN: "auto",
			},
			local: { tryBundle: (outputDir) => localBuild(spec, outputDir) },
		},
	};
}

const ldflags = (version: string, buildTime: string) =>
	`-s -w -X ${VERSION_PKG}.Version=${version} -X ${VERSION_PKG}.BuildTime=${buildTime}`;

const buildArgs = (b: GoBinary, version: string, buildTime: string) => [
	"build",
	"-trimpath",
	"-buildvcs=false",
	...(b.tags?.length ? ["-tags", b.tags.join(",")] : []),
	"-ldflags",
	ldflags(version, buildTime),
	"-o",
	b.out,
	b.pkg,
];

function localBuild(spec: GoAssetSpec, outputDir: string): boolean {
	if (process.env.GO_BUNDLING === "docker") return false; // force the Docker path
	if (spawnSync("go", ["version"], { stdio: "ignore" }).status !== 0) {
		return false; // no local Go -> Docker
	}
	const buildTime = new Date().toISOString().replace(/\.\d+Z$/, "Z");
	const shas: Record<string, string> = {};

	for (const b of spec.binaries) {
		const out = path.join(outputDir, b.out);
		fs.mkdirSync(path.dirname(out), { recursive: true });
		const args = buildArgs({ ...b, out }, spec.version, buildTime);
		process.stderr.write(`go ${b.pkg} (linux/${b.goarch}) -> ${b.out}\n`);
		const r = spawnSync("go", args, {
			cwd: spec.backendDir,
			stdio: "inherit",
			env: {
				...process.env,
				CGO_ENABLED: "0",
				GOOS: "linux",
				GOARCH: b.goarch,
			},
		});
		if (r.status !== 0)
			throw new Error(`go build ${b.pkg} (${b.goarch}) failed`);
		if (process.platform !== "win32") fs.chmodSync(out, 0o755);
		shas[b.out] = crypto
			.createHash("sha256")
			.update(fs.readFileSync(out))
			.digest("hex");

		if (b.lambdaZip) {
			const zip = path.join(outputDir, b.lambdaZip);
			const z = spawnSync(
				"go",
				["tool", "build-lambda-zip", "-o", zip, out],
				{
					cwd: spec.backendDir,
					stdio: "inherit",
				},
			);
			if (z.status !== 0)
				throw new Error(`build-lambda-zip ${b.out} failed`);
			fs.rmSync(out);
		}
	}

	if (spec.manifest) {
		const { keyPrefix, manifestPaths } = spec.manifest;
		const manifest = {
			version: spec.version,
			buildTime,
			binaries: Object.fromEntries(
				spec.binaries.map((b) => [
					b.goarch,
					{ key: keyPrefix + b.out, sha256: shas[b.out] },
				]),
			),
		};
		for (const p of manifestPaths) {
			fs.mkdirSync(path.dirname(path.join(outputDir, p)), {
				recursive: true,
			});
			fs.writeFileSync(
				path.join(outputDir, p),
				JSON.stringify(manifest, null, 2),
			);
		}
	}
	return true;
}

/** Same build as localBuild, as a bash script for the Docker fallback. */
function dockerScript(spec: GoAssetSpec): string {
	const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
	const lines = [
		"set -euo pipefail",
		"cd /asset-input",
		"BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)",
	];
	for (const b of spec.binaries) {
		const out = `/asset-output/${b.out}`;
		const args = buildArgs({ ...b, out }, spec.version, "$BUILD_TIME").map(
			(a) => (a.includes("$BUILD_TIME") ? `"${a}"` : q(a)),
		);
		lines.push(
			`mkdir -p "$(dirname ${out})"`,
			`GOARCH=${b.goarch} go ${args.join(" ")}`,
			`chmod 755 ${out}`,
		);
		if (b.lambdaZip) {
			// GOARCH/GOOS reset so the zip tool itself runs on the container's arch.
			lines.push(
				`GOOS= GOARCH= go tool build-lambda-zip -o /asset-output/${b.lambdaZip} ${out}`,
				`rm ${out}`,
			);
		}
	}
	if (spec.manifest) {
		const { keyPrefix, manifestPaths } = spec.manifest;
		const entries = spec.binaries
			.map(
				(b) =>
					`"${b.goarch}": {"key": "${keyPrefix}${b.out}", "sha256": "'"$(sha256sum /asset-output/${b.out} | cut -d' ' -f1)"'"}`,
			)
			.join(", ");
		const json = `'{"version": "${spec.version}", "buildTime": "'"$BUILD_TIME"'", "binaries": {${entries}}}'`;
		for (const p of manifestPaths) {
			lines.push(
				`mkdir -p "$(dirname /asset-output/${p})"`,
				`echo ${json} > /asset-output/${p}`,
			);
		}
	}
	return lines.join("\n");
}

/**
 * Version stamped into binaries: $VERSION, else the git short SHA of the repo
 * holding `dir`, else "dev".
 */
export function resolveVersion(dir: string): string {
	if (process.env.VERSION) return process.env.VERSION.slice(0, 12);
	const r = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
		cwd: dir,
		encoding: "utf8",
	});
	return r.status === 0 ? r.stdout.trim() : "dev";
}

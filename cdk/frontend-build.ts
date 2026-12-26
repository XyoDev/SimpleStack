import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import type * as s3assets from "aws-cdk-lib/aws-s3-assets";

/**
 * Builds the Vite frontend as CDK asset bundling: `npm ci && npm run build`,
 * then the contents of dist/ become the asset.
 *
 * Uses the local Node/npm when available (CI: actions/setup-node), otherwise
 * the official node image in Docker (force it with FRONTEND_BUNDLING=docker,
 * like GO_BUNDLING=docker in go-build.ts). The build is environment-independent — runtime
 * settings are delivered as /config.json by the BucketDeployment — so the
 * asset hash is just a fingerprint of the frontend sources.
 */

const NODE_IMAGE = "public.ecr.aws/docker/library/node:22";
const SOURCE_EXCLUDES = [
	"node_modules",
	"dist",
	".env.local",
	".env.*.local",
	"coverage",
];

/** @param frontendDir the Vite project (the directory holding package.json). */
export function frontendAssetOptions(
	frontendDir: string,
): s3assets.AssetOptions {
	return {
		assetHashType: cdk.AssetHashType.CUSTOM,
		assetHash: cdk.FileSystem.fingerprint(frontendDir, {
			exclude: SOURCE_EXCLUDES,
		}),
		bundling: {
			image: cdk.DockerImage.fromRegistry(NODE_IMAGE),
			environment: {
				HOME: "/tmp",
				npm_config_cache: "/tmp/.npm",
				CI: "true",
			},
			command: [
				"bash",
				"-c",
				[
					"set -euo pipefail",
					// Build from a copy: the mounted node_modules (if any) may hold
					// host-platform native binaries (esbuild/rollup) that won't run here.
					"mkdir -p /tmp/app",
					"tar -C /asset-input --exclude=./node_modules --exclude=./dist -cf - . | tar -C /tmp/app -xf -",
					"cd /tmp/app",
					"npm ci --no-audit --no-fund",
					"npm run build",
					"cp -r dist/. /asset-output/",
				].join("\n"),
			],
			local: {
				tryBundle: (outputDir) => localBuild(frontendDir, outputDir),
			},
		},
	};
}

function localBuild(frontendDir: string, outputDir: string): boolean {
	if (process.env.FRONTEND_BUNDLING === "docker") return false;
	// npm is npm.cmd on Windows, which needs a shell to run.
	const shell = process.platform === "win32";
	const run = (args: string[]) =>
		spawnSync("npm", args, {
			cwd: frontendDir,
			stdio: ["ignore", process.stderr, "inherit"],
			shell,
		});
	if (
		spawnSync("npm", ["--version"], { stdio: "ignore", shell }).status !== 0
	)
		return false;

	process.stderr.write("frontend: npm ci && npm run build\n");
	if (run(["ci", "--no-audit", "--no-fund"]).status !== 0)
		throw new Error("frontend: npm ci failed");
	if (run(["run", "build"]).status !== 0)
		throw new Error("frontend: npm run build failed");

	fs.cpSync(path.join(frontendDir, "dist"), outputDir, { recursive: true });
	return true;
}

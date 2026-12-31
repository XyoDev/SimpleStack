import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import type * as s3assets from "aws-cdk-lib/aws-s3-assets";

/**
 * Builds the frontend with local Node, or in Docker (forced with
 * FRONTEND_BUNDLING=docker). Settings come from /config.json, so the asset hash
 * depends only on the sources.
 */

const NODE_IMAGE = "public.ecr.aws/docker/library/node:22";
const SOURCE_EXCLUDES = [
	"node_modules",
	"dist",
	".env.local",
	".env.*.local",
	"coverage",
];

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
					// Build from a copy: node_modules may hold another
					// platform's binaries.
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
	// npm is npm.cmd on Windows, which needs a shell.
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

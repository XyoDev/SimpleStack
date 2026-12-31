import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export { siteRequestCode } from "../edge/site-request-loader";

export const EDGE_DIR = path.join(__dirname, "..", "edge");

/** Baked in: Lambda@Edge has no env vars. */
export interface EdgeAuthConfig {
	userPoolId: string;
	region: string;
	/** Matched exactly. */
	publicPaths: string[];
	publicPrefixes: string[];
}

/** Copies edge/auth.js and its generated config.json into a temp dir. */
export function edgeAuthBundle(config: EdgeAuthConfig): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edge-auth-"));
	fs.copyFileSync(path.join(EDGE_DIR, "auth.js"), path.join(dir, "auth.js"));
	fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(config));
	return dir;
}

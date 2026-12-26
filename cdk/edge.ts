import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export { siteRequestCode } from "../edge/site-request-loader";

/** The edge function sources shipped with SimpleStack. */
export const EDGE_DIR = path.join(__dirname, "..", "edge");

/** Settings baked into the Lambda@Edge authorizer (it has no env vars). */
export interface EdgeAuthConfig {
	userPoolId: string;
	region: string;
	/** Paths that pass without a token, matched exactly (e.g. /api/health). */
	publicPaths: string[];
	/** Path prefixes that pass without a token (e.g. /api/public/). */
	publicPrefixes: string[];
}

/** Copies edge/auth.js plus a generated config.json into a fresh asset dir. */
export function edgeAuthBundle(config: EdgeAuthConfig): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edge-auth-"));
	fs.copyFileSync(path.join(EDGE_DIR, "auth.js"), path.join(dir, "auth.js"));
	fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(config));
	return dir;
}

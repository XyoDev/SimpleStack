"use strict";
/**
 * Lambda@Edge viewer-request authorizer for /api/*.
 *
 * CloudFront runs this before the request reaches the origin, and rejects
 * anything without a valid Cognito ID token. Lambda@Edge cannot use environment
 * variables, so CDK writes config.json next to this file at synth time
 * (edgeAuthBundle in cdk/edge.ts).
 *
 * Checks: RS256 signature against the user pool JWKS, iss, token_use=id, exp.
 * The audience (app client ID) is checked again by the Go backend, which also
 * re-verifies everything — this layer only keeps unauthenticated traffic off
 * the Lambda.
 *
 * No dependencies: only node:crypto and node:https, so there is no bundling.
 */
const crypto = require("node:crypto");
const https = require("node:https");

let config;
try {
	config = require("./config.json");
} catch {
	config = {
		userPoolId: "",
		region: "us-east-1",
		publicPaths: [],
		publicPrefixes: [],
	};
}

const issuer = () =>
	`https://cognito-idp.${config.region}.amazonaws.com/${config.userPoolId}`;

// kid -> KeyObject. Module scope survives across warm invocations.
let keys = new Map();
let lastFetch = 0;
const REFETCH_MS = 5 * 60 * 1000;

function fetchJson(url) {
	return new Promise((resolve, reject) => {
		https
			.get(url, { timeout: 3000 }, (res) => {
				if (res.statusCode !== 200) {
					res.resume();
					return reject(new Error(`JWKS HTTP ${res.statusCode}`));
				}
				let body = "";
				res.on("data", (c) => (body += c));
				res.on("end", () => {
					try {
						resolve(JSON.parse(body));
					} catch (e) {
						reject(e);
					}
				});
			})
			.on("timeout", function () {
				this.destroy(new Error("JWKS timeout"));
			})
			.on("error", reject);
	});
}

let jwksFetcher = () => fetchJson(`${issuer()}/.well-known/jwks.json`);

async function getKey(kid) {
	if (keys.has(kid)) return keys.get(kid);
	// Unknown kid: refresh (rate-limited) to pick up key rotation.
	if (Date.now() - lastFetch < REFETCH_MS && keys.size > 0) return undefined;
	lastFetch = Date.now();
	const jwks = await jwksFetcher();
	keys = new Map(
		(jwks.keys || []).map((jwk) => [
			jwk.kid,
			crypto.createPublicKey({ key: jwk, format: "jwk" }),
		]),
	);
	return keys.get(kid);
}

const b64urlJson = (s) =>
	JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

async function verify(token) {
	const parts = token.split(".");
	if (parts.length !== 3) throw new Error("malformed token");
	const [h, p, s] = parts;
	const header = b64urlJson(h);
	if (header.alg !== "RS256") throw new Error("unexpected alg");

	const key = await getKey(header.kid);
	if (!key) throw new Error("unknown kid");

	const ok = crypto.verify(
		"RSA-SHA256",
		Buffer.from(`${h}.${p}`),
		key,
		Buffer.from(s, "base64url"),
	);
	if (!ok) throw new Error("bad signature");

	const claims = b64urlJson(p);
	const now = Math.floor(Date.now() / 1000);
	if (claims.iss !== issuer()) throw new Error("bad issuer");
	if (claims.token_use !== "id") throw new Error("not an id token");
	if (typeof claims.exp !== "number" || claims.exp < now - 30)
		throw new Error("expired");
	return claims;
}

const unauthorized = (message) => ({
	status: "401",
	statusDescription: "Unauthorized",
	headers: {
		"content-type": [{ key: "Content-Type", value: "application/json" }],
		"cache-control": [{ key: "Cache-Control", value: "no-store" }],
	},
	body: JSON.stringify({ error: message }),
});

/**
 * publicPaths match exactly; publicPrefixes match the start of the path
 * (e.g. "/api/public/" for share links). A prefix match is refused when the
 * path has "." or ".." segments or empty segments, so it can't be walked out
 * of the public area. The Go backend checks tokens again either way.
 */
function isPublic(uri) {
	if (config.publicPaths.includes(uri)) return true;
	const prefixes = config.publicPrefixes || [];
	if (!prefixes.some((p) => uri.startsWith(p))) return false;
	return !uri
		.split("/")
		.slice(1)
		.some(
			(seg) =>
				seg === "" ||
				seg === "." ||
				seg === ".." ||
				/%2e|%2f|%5c/i.test(seg),
		);
}

exports.handler = async (event) => {
	const request = event.Records[0].cf.request;

	if (request.method === "OPTIONS") return request;
	if (isPublic(request.uri)) return request;

	const header = request.headers.authorization?.[0]?.value || "";
	const token = header.startsWith("Bearer ") ? header.slice(7) : "";
	if (!token) return unauthorized("Authorization token required");

	try {
		await verify(token);
		return request;
	} catch (err) {
		console.warn("edge auth rejected request:", err.message);
		return unauthorized("Unauthorized");
	}
};

// Test hooks.
exports._setConfig = (c) => (config = c);
exports._setJwksFetcher = (f) => {
	jwksFetcher = f;
	keys = new Map();
	lastFetch = 0;
};

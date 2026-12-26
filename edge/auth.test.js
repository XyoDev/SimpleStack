"use strict";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const edge = require("./auth");

const POOL = "us-east-1_TEST";
const ISS = `https://cognito-idp.us-east-1.amazonaws.com/${POOL}`;
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
	modulusLength: 2048,
});
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" };

edge._setConfig({
	userPoolId: POOL,
	region: "us-east-1",
	publicPaths: ["/api/health", "/api/login"],
	publicPrefixes: ["/api/public/"],
});
edge._setJwksFetcher(async () => ({ keys: [jwk] }));

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function sign(claims, { kid = "k1", key = privateKey } = {}) {
	const data = `${b64({ alg: "RS256", kid })}.${b64(claims)}`;
	return `${data}.${crypto.sign("RSA-SHA256", Buffer.from(data), key).toString("base64url")}`;
}
const valid = () => ({
	iss: ISS,
	token_use: "id",
	exp: Math.floor(Date.now() / 1000) + 600,
	email: "a@b.com",
});

const event = (uri, token, method = "GET") => ({
	Records: [
		{
			cf: {
				request: {
					uri,
					method,
					headers: token
						? {
								authorization: [
									{
										key: "Authorization",
										value: `Bearer ${token}`,
									},
								],
							}
						: {},
				},
			},
		},
	],
});
const isPassThrough = (r) => r.uri !== undefined;

test("public paths pass without a token", async () => {
	assert.ok(isPassThrough(await edge.handler(event("/api/health"))));
});

test("public prefixes pass without a token", async () => {
	assert.ok(
		isPassThrough(
			await edge.handler(event("/api/public/shares/AbC-123_xyz")),
		),
	);
});

test("public prefixes can't be walked out of", async () => {
	for (const uri of [
		"/api/public/../categories",
		"/api/public/shares/../../me",
		"/api/public/./x",
		"/api/public//x",
		"/api/public/%2e%2e/me",
		"/api/public/shares%2F..%2F..%2Fme",
		"/api/publicity",
	]) {
		assert.equal((await edge.handler(event(uri))).status, "401", uri);
	}
});

test("CORS preflight passes", async () => {
	assert.ok(
		isPassThrough(await edge.handler(event("/api/me", null, "OPTIONS"))),
	);
});

test("missing token is 401", async () => {
	assert.equal((await edge.handler(event("/api/me"))).status, "401");
});

test("valid id token passes", async () => {
	assert.ok(
		isPassThrough(await edge.handler(event("/api/me", sign(valid())))),
	);
});

test("rejects expired, wrong issuer, access token, forged signature", async () => {
	const other = crypto.generateKeyPairSync("rsa", {
		modulusLength: 2048,
	}).privateKey;
	const bad = [
		sign({ ...valid(), exp: 1 }),
		sign({ ...valid(), iss: "https://evil" }),
		sign({ ...valid(), token_use: "access" }),
		sign(valid(), { key: other }),
		"not.a.jwt",
	];
	for (const t of bad) {
		assert.equal(
			(await edge.handler(event("/api/me", t))).status,
			"401",
			t.slice(0, 20),
		);
	}
});

"use strict";
// CloudFront Functions have no modules, so site-request.js is a bare script
// with placeholders filled in here.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Either quote style, so reformatting can't break the lookup.
const HOST_PLACEHOLDER = /var CANONICAL_HOST = (['"])\1;/;
const EXEMPT_PLACEHOLDER = /var REDIRECT_EXEMPT = \{\};/;

const SAFE_PATH = /^\/[A-Za-z0-9._~\-/]*$/;

function siteRequestCode(canonicalHost, redirectExempt = []) {
	const src = fs.readFileSync(
		path.join(__dirname, "site-request.js"),
		"utf8",
	);
	if (!HOST_PLACEHOLDER.test(src))
		throw new Error(
			"site-request.js: CANONICAL_HOST placeholder not found",
		);
	if (!EXEMPT_PLACEHOLDER.test(src))
		throw new Error(
			"site-request.js: REDIRECT_EXEMPT placeholder not found",
		);
	const host = String(canonicalHost || "").toLowerCase();
	if (!/^[a-z0-9.-]*$/.test(host))
		throw new Error(`invalid domain name: ${canonicalHost}`);
	const exempt = Array.isArray(redirectExempt)
		? Object.fromEntries(redirectExempt.map((p) => [p, p]))
		: { ...redirectExempt };
	for (const [from, to] of Object.entries(exempt)) {
		for (const p of [from, to]) {
			if (typeof p !== "string" || !SAFE_PATH.test(p))
				throw new Error(`invalid redirect-exempt path: ${p}`);
		}
	}
	return src
		.replace(HOST_PLACEHOLDER, `var CANONICAL_HOST = "${host}";`)
		.replace(
			EXEMPT_PLACEHOLDER,
			`var REDIRECT_EXEMPT = ${JSON.stringify(exempt)};`,
		);
}

function siteRequestHandler(canonicalHost, redirectExempt) {
	const ctx = {};
	vm.runInNewContext(siteRequestCode(canonicalHost, redirectExempt), ctx);
	return ctx.handler;
}

module.exports = { siteRequestCode, siteRequestHandler };

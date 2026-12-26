"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { siteRequestHandler } = require("./site-request-loader");

const request = (uri, host, querystring = {}) => ({
	request: {
		uri,
		method: "GET",
		querystring,
		headers: host ? { host: { value: host } } : {},
	},
});

test("rewrites client-side routes to /index.html", () => {
	const handler = siteRequestHandler("");
	assert.equal(
		handler(request("/home", "x.cloudfront.net")).uri,
		"/index.html",
	);
	assert.equal(handler(request("/", "x.cloudfront.net")).uri, "/index.html");
	assert.equal(
		handler(request("/assets/app-1a2b.js", "x.cloudfront.net")).uri,
		"/assets/app-1a2b.js",
	);
	assert.equal(
		handler(request("/config.json", "x.cloudfront.net")).uri,
		"/config.json",
	);
});

test("without a domain, every host is served", () => {
	const handler = siteRequestHandler("");
	assert.equal(
		handler(request("/home", "www.example.com")).uri,
		"/index.html",
	);
});

test("serves the canonical host, case-insensitively", () => {
	const handler = siteRequestHandler("example.com");
	assert.equal(handler(request("/home", "example.com")).uri, "/index.html");
	assert.equal(handler(request("/home", "Example.com")).uri, "/index.html");
});

test("redirects other hosts to the canonical host, keeping path and query", () => {
	const handler = siteRequestHandler("example.com");
	for (const host of ["www.example.com", "d111111abcdef8.cloudfront.net"]) {
		const res = handler(
			request("/home", host, {
				code: { value: "abc" },
				tag: {
					value: "a",
					multiValue: [{ value: "a" }, { value: "b" }],
				},
				flag: { value: "" },
			}),
		);
		assert.equal(res.statusCode, 301);
		assert.equal(
			res.headers.location.value,
			"https://example.com/home?code=abc&tag=a&tag=b&flag",
		);
	}
	const plain = handler(request("/", "www.example.com"));
	assert.equal(plain.headers.location.value, "https://example.com/");
});

test("serves redirect-exempt paths on every host", () => {
	const handler = siteRequestHandler("example.com", ["/sw.js"]);
	for (const host of ["www.example.com", "example.com"]) {
		const res = handler(request("/sw.js", host));
		assert.equal(res.statusCode, undefined);
		assert.equal(res.uri, "/sw.js");
	}
	assert.equal(
		handler(request("/sw.json", "www.example.com")).statusCode,
		301,
	);
});

test("serves mapped paths from another file on other hosts only", () => {
	const handler = siteRequestHandler("example.com", {
		"/sw.js": "/sw-remove.js",
	});
	assert.equal(
		handler(request("/sw.js", "www.example.com")).uri,
		"/sw-remove.js",
	);
	assert.equal(handler(request("/sw.js", "example.com")).uri, "/sw.js");
	assert.equal(
		handler(request("/constructor", "www.example.com")).statusCode,
		301,
	);
});

test("rejects unsafe values before they reach the function source", () => {
	assert.throws(() => siteRequestHandler('evil";alert(1)//'));
	assert.throws(() => siteRequestHandler("example.com", ['/a"];x()//']));
	assert.throws(() => siteRequestHandler("example.com", ["no-slash"]));
	assert.throws(() =>
		siteRequestHandler("example.com", { "/sw.js": '/x"};y()//' }),
	);
});

test("a request without a Host header is redirected, not served", () => {
	assert.equal(
		siteRequestHandler("example.com")(request("/", undefined)).statusCode,
		301,
	);
});

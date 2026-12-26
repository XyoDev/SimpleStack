// CloudFront Function (cloudfront-js-2.0), viewer request on the site (S3)
// behavior. /api/* has its own behavior and never reaches this function.
//
//  - Any host other than CANONICAL_HOST (www.<domain>, the *.cloudfront.net
//    name) gets a 301 to the canonical host, keeping path and query. Sign-in
//    only works there: it's the URL registered as the Cognito callback.
//    Paths in REDIRECT_EXEMPT are served there instead, from the path they map
//    to: a service worker script, for example, which browsers refuse to
//    follow through a redirect, or a stand-in such as a worker that removes
//    itself.
//  - Client-side routes (/home, /login: no "." in the path) are rewritten to
//    /index.html, without a distribution-wide 403/404 error page that would
//    also mask API errors.
//
// CANONICAL_HOST and REDIRECT_EXEMPT are filled in at synth
// (site-request-loader.js). Empty CANONICAL_HOST: no redirect.
var CANONICAL_HOST = "";
var REDIRECT_EXEMPT = {};

function queryString(qs) {
	var parts = [];
	for (var key in qs) {
		var param = qs[key];
		var values = param.multiValue ? param.multiValue : [param];
		for (var i = 0; i < values.length; i++) {
			parts.push(
				values[i].value === "" ? key : key + "=" + values[i].value,
			);
		}
	}
	return parts.length ? "?" + parts.join("&") : "";
}

function handler(event) {
	var req = event.request;
	var host = req.headers.host ? req.headers.host.value.toLowerCase() : "";
	if (CANONICAL_HOST && host !== CANONICAL_HOST) {
		if (Object.prototype.hasOwnProperty.call(REDIRECT_EXEMPT, req.uri)) {
			req.uri = REDIRECT_EXEMPT[req.uri];
			return req;
		}
		return {
			statusCode: 301,
			statusDescription: "Moved Permanently",
			headers: {
				location: {
					value:
						"https://" +
						CANONICAL_HOST +
						req.uri +
						queryString(req.querystring),
				},
				"cache-control": { value: "max-age=3600" },
			},
		};
	}
	if (req.uri.indexOf(".") === -1) req.uri = "/index.html";
	return req;
}

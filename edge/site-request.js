// CloudFront Function for the site. Redirects other hosts to CANONICAL_HOST
// (the only one Cognito returns to), except REDIRECT_EXEMPT paths, and rewrites
// client-side routes to /index.html. site-request-loader.js fills in the
// placeholders.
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

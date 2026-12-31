// Package version is stamped at build time by cdk/go-build.ts.
package version

var (
	// Git SHA.
	Version = "dev"
	// RFC 3339.
	BuildTime = ""
	// "lambda" or "server", set by each entry point.
	Runtime = "server"
)

// Package version is stamped at build time via -ldflags: the SimpleStack CDK
// library (cdk/go-build.ts) sets Version and BuildTime on this package.
package version

var (
	// Version is the git SHA (or "dev" for local builds).
	Version = "dev"
	// BuildTime is an RFC 3339 timestamp.
	BuildTime = ""
	// Runtime is "lambda" or "server", set by each entry point.
	Runtime = "server"
)

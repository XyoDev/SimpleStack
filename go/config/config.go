// Package config loads the runtime settings every SimpleStack app shares,
// from environment variables. The same variables are used by the local server
// and the Lambda function; only their values differ. Per-environment values
// live in env/local.env and env/prod.env at the repo root (see LoadEnvFile and
// the CDK AppStack).
//
// Apps embed Base in their own config:
//
//	type Config struct {
//		config.Base
//		UsersTable string
//	}
//
//	func Load() Config {
//		return Config{Base: config.LoadBase(), UsersTable: os.Getenv("USERS_TABLE")}
//	}
package config

import (
	"os"
	"strings"
)

type Base struct {
	// Port the local server listens on. Ignored in Lambda.
	Port string
	// APIPrefix is the path every route is mounted under. CloudFront routes
	// /api/* to the Lambda origin, so the prefix is kept end to end.
	APIPrefix string

	CognitoRegion     string
	CognitoUserPoolID string
	CognitoClientID   string

	// GoogleClientID enables direct Google ID token signup/login
	// (authProvider "google").
	GoogleClientID string

	// CORSOrigins is a comma separated allow-list. Empty means allow all,
	// which is only appropriate for local development.
	CORSOrigins []string

	// Store selects the persistence backend: "sqlite" (local server) or
	// "dynamodb" (Lambda; the CDK AppStack sets it).
	Store string
	// SQLitePath is the database file for Store "sqlite".
	SQLitePath string

	// Environment is "production" in AWS, "development" by default.
	Environment string
}

// LoadBase reads the shared settings from the environment.
func LoadBase() Base {
	return Base{
		Port:              Env("PORT", "8080"),
		APIPrefix:         Env("API_PREFIX", "/api"),
		CognitoRegion:     Env("COGNITO_REGION", "us-east-1"),
		CognitoUserPoolID: os.Getenv("COGNITO_USER_POOL_ID"),
		CognitoClientID:   os.Getenv("COGNITO_CLIENT_ID"),
		GoogleClientID:    os.Getenv("GOOGLE_CLIENT_ID"),
		CORSOrigins:       SplitList(os.Getenv("CORS_ORIGIN")),
		Store:             Env("STORE", "sqlite"),
		SQLitePath:        Env("SQLITE_PATH", "app.db"),
		Environment:       Env("APP_ENV", "development"),
	}
}

func (b Base) IsProduction() bool { return b.Environment == "production" }

// Env returns the variable's value, or fallback when it is unset or empty.
func Env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

// SplitList splits a comma separated value, dropping empty items.
func SplitList(v string) []string {
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

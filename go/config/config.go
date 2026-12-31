// Package config loads the settings every app shares from environment
// variables. Apps embed Base in their own Config.
package config

import (
	"os"
	"strings"
)

type Base struct {
	Port      string
	APIPrefix string

	CognitoRegion     string
	CognitoUserPoolID string
	CognitoClientID   string

	// Enables Google ID tokens on signup and login.
	GoogleClientID string

	// Empty allows every origin (local development only).
	CORSOrigins []string

	// "sqlite" or "dynamodb"
	Store      string
	SQLitePath string

	Environment string
}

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

// Env returns fallback when the variable is unset or empty.
func Env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

func SplitList(v string) []string {
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

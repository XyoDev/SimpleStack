// Package config loads the app's settings from environment variables:
// SimpleStack's shared ones (config.Base) plus this app's own.
package config

import (
	"os"

	"github.com/XyoDev/SimpleStack/go/config"
)

type Config struct {
	config.Base
	// UsersTable is the DynamoDB users table (Lambda; infra/bin/app.ts sets it).
	UsersTable string
}

func Load() Config {
	return Config{
		Base:       config.LoadBase(),
		UsersTable: os.Getenv("USERS_TABLE"),
	}
}

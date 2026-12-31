package config

import (
	"os"

	"github.com/XyoDev/SimpleStack/go/config"
)

type Config struct {
	config.Base
	UsersTable string
}

func Load() Config {
	return Config{
		Base:       config.LoadBase(),
		UsersTable: os.Getenv("USERS_TABLE"),
	}
}

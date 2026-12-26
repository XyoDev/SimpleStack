// Package app wires config, store and verifiers into the Gin engine. It is
// the shared bootstrap for cmd/server and cmd/lambda.
package app

import (
	"context"
	"log/slog"

	"github.com/gin-gonic/gin"

	"github.com/XyoDev/SimpleStack/go/auth"
	"github.com/XyoDev/SimpleStack/go/web"

	"example.com/simpleapp/backend/internal/api"
	"example.com/simpleapp/backend/internal/config"
	"example.com/simpleapp/backend/internal/store"
)

type App struct {
	Config config.Config
	Engine *gin.Engine
	Logger *slog.Logger
	store  *store.Store
}

func New(ctx context.Context) (*App, error) {
	cfg := config.Load()
	log := web.NewLogger()

	st, err := store.New(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if cfg.CognitoUserPoolID == "" {
		log.Warn("COGNITO_USER_POOL_ID / COGNITO_CLIENT_ID not set: authenticated routes will reject every request")
	}
	engine := api.NewRouter(api.Deps{
		Config: cfg,
		Store:  st,
		Verifiers: auth.NewVerifiers(cfg.CognitoRegion, cfg.CognitoUserPoolID,
			cfg.CognitoClientID, cfg.GoogleClientID),
		Logger: log,
	})
	return &App{Config: cfg, Engine: engine, Logger: log, store: st}, nil
}

func (a *App) Close() error { return a.store.Close() }

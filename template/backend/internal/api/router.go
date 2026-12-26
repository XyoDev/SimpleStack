// Package api builds the Gin engine. Both entry points (cmd/server and
// cmd/lambda) call NewRouter, so routes, auth and behaviour are identical.
package api

import (
	"log/slog"

	"github.com/gin-gonic/gin"

	"github.com/XyoDev/SimpleStack/go/accounts"
	"github.com/XyoDev/SimpleStack/go/auth"
	"github.com/XyoDev/SimpleStack/go/web"

	"example.com/simpleapp/backend/internal/config"
	"example.com/simpleapp/backend/internal/store"
)

type Deps struct {
	Config    config.Config
	Store     *store.Store
	Verifiers auth.Verifiers
	Logger    *slog.Logger
}

func NewRouter(d Deps) *gin.Engine {
	r := web.NewEngine(web.EngineConfig{
		Production:  d.Config.IsProduction(),
		CORSOrigins: d.Config.CORSOrigins,
		Logger:      d.Logger,
	})
	acc := accounts.New(d.Store.Users, d.Verifiers, d.Logger)

	api := r.Group(d.Config.APIPrefix)

	// Public routes. These must also be public at the edge: publicApiPaths
	// and publicApiPrefixes in infra/bin/app.ts (the defaults cover these).
	api.GET("/health", web.Health)
	acc.MountPublic(api) // POST /signup, POST /login

	// Everything below requires a valid Cognito ID token.
	authed := api.Group("", acc.RequireUser())
	authed.GET("/me", acc.Me)

	// Add the app's routes here, e.g.:
	//   authed.GET("/items", web.Handle(d.Logger, h.listItems))
	// and read the signed-in user with accounts.Current(c).

	return r
}

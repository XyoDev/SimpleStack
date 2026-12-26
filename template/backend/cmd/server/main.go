// Command server runs the API as a plain HTTP server, for local development
// (`npm run dev` at the repo root starts it). AWS runs cmd/lambda.
//
//	go run ./cmd/server -env ../env/local.env
package main

import (
	"log"

	"github.com/XyoDev/SimpleStack/go/serverrun"

	"example.com/simpleapp/backend/internal/app"
)

func main() {
	if err := serverrun.LoadEnvFlag(); err != nil {
		log.Fatal(err)
	}
	ctx, stop := serverrun.SignalContext()
	defer stop()

	a, err := app.New(ctx)
	if err != nil {
		log.Fatalf("init: %v", err)
	}
	defer a.Close()

	if err := serverrun.Run(ctx, ":"+a.Config.Port, a.Engine, a.Logger); err != nil {
		log.Fatal(err)
	}
}

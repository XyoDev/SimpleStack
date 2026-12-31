// Command lambda runs the API on AWS Lambda, behind CloudFront.
package main

import (
	"context"
	"log"

	"github.com/XyoDev/SimpleStack/go/lambdarun"
	"github.com/XyoDev/SimpleStack/go/version"

	"example.com/simpleapp/backend/internal/app"
)

func main() {
	version.Runtime = "lambda" // before app.New, so the logger is tagged
	a, err := app.New(context.Background())
	if err != nil {
		log.Fatalf("init: %v", err)
	}
	// With api.durable in infra/bin/app.ts, use lambdarun.StartDurable.
	lambdarun.Start(a.Engine)
}

// Package lambdarun serves an http.Handler (a Gin engine) as an AWS Lambda
// function behind a Function URL, which delivers HTTP API v2-shaped events.
//
// Request flow in AWS (the CDK AppStack):
//
//	Browser -> CloudFront (/api/*) -> Lambda@Edge viewer-request (Cognito JWT check)
//	        -> Lambda Function URL on the "live" alias -> this binary
//
// Build: CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -tags lambda.norpc -o bootstrap ./cmd/lambda
// Runtime: provided.al2023, handler "bootstrap". The CDK AppStack builds and
// zips it during synth.
package lambdarun

import (
	"context"
	"crypto/subtle"
	"net/http"
	"os"

	"github.com/aws/aws-durable-execution-sdk-go/durable"
	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/awslabs/aws-lambda-go-api-proxy/httpadapter"

	"github.com/XyoDev/SimpleStack/go/version"
)

// Start serves h as a plain Lambda function. It does not return. Use it when
// the AppStack's api.durable is false (the default).
func Start(h http.Handler) {
	version.Runtime = "lambda"
	lambda.Start(Handler(h))
}

// OriginSecretHeader is the header CloudFront adds to every request it sends
// to the Function URL when the AppStack has api.originSecret set, and
// OriginSecretEnv the Lambda environment variable that holds the expected
// value (set when api.originSecret is "require").
const (
	OriginSecretHeader = "X-Origin-Verify"
	OriginSecretEnv    = "ORIGIN_VERIFY_SECRET"
)

// Handler converts Function URL events to requests for h and back. When
// ORIGIN_VERIFY_SECRET is set, requests that didn't come through CloudFront
// are refused first (RequireOriginSecret).
func Handler(h http.Handler) func(context.Context, events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	adapter := httpadapter.NewV2(RequireOriginSecret(h, os.Getenv(OriginSecretEnv)))
	return adapter.ProxyWithContext
}

// RequireOriginSecret answers 403 to any request whose X-Origin-Verify header
// isn't secret, and removes the header from the rest before h sees them. The
// Function URL is public (CloudFront's origin access control would replace
// the Authorization header that carries the user's token), so this is what
// keeps callers from skipping CloudFront and its Lambda@Edge token check.
// An empty secret returns h unchanged.
func RequireOriginSecret(h http.Handler, secret string) http.Handler {
	if secret == "" {
		return h
	}
	want := []byte(secret)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := []byte(r.Header.Get(OriginSecretHeader))
		if subtle.ConstantTimeCompare(got, want) != 1 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"error":"Forbidden"}`))
			return
		}
		r.Header.Del(OriginSecretHeader)
		h.ServeHTTP(w, r)
	})
}

// StartDurable serves h as a Lambda durable function. It does not return.
// The AppStack must have api.durable set: durable functions need a durable
// config on the function, and a plain invocation can't run this handler.
//
// The durable SDK unwraps its execution envelope and hands over the HTTP
// event; it is served inside one durable step, so the response is
// checkpointed and the execution is visible in the Lambda console.
func StartDurable(h http.Handler) {
	version.Runtime = "lambda"
	serve := Handler(h)
	durable.Start(func(ctx durable.Context, req events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
		return durable.Step(ctx, "http",
			func(sc durable.StepContext) (events.APIGatewayV2HTTPResponse, error) {
				return serve(sc, req)
			},
			// HTTP handlers are not idempotent (e.g. POST /signup), so never
			// re-run a request body after an interrupted invocation.
			durable.WithSemantics(durable.AtMostOnce),
			durable.WithRetry(durable.NoRetry()),
		)
	})
}

// Package lambdarun serves an http.Handler on AWS Lambda behind a Function URL.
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

// Start serves h as a plain Lambda function. It does not return.
func Start(h http.Handler) {
	version.Runtime = "lambda"
	lambda.Start(Handler(h))
}

// CloudFront sends the secret in this header (api.originSecret in the CDK
// AppStack); the env var holds the expected value.
const (
	OriginSecretHeader = "X-Origin-Verify"
	OriginSecretEnv    = "ORIGIN_VERIFY_SECRET"
)

// Handler converts Function URL events for h. With ORIGIN_VERIFY_SECRET set, it
// refuses requests that skipped CloudFront.
func Handler(h http.Handler) func(context.Context, events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	adapter := httpadapter.NewV2(RequireOriginSecret(h, os.Getenv(OriginSecretEnv)))
	return adapter.ProxyWithContext
}

// RequireOriginSecret answers 403 without the right X-Origin-Verify header, so
// callers can't skip the edge token check through the public Function URL. An
// empty secret returns h unchanged.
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

// StartDurable serves h as a durable function; the AppStack needs api.durable.
// It does not return.
func StartDurable(h http.Handler) {
	version.Runtime = "lambda"
	serve := Handler(h)
	durable.Start(func(ctx durable.Context, req events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
		return durable.Step(ctx, "http",
			func(sc durable.StepContext) (events.APIGatewayV2HTTPResponse, error) {
				return serve(sc, req)
			},
			// HTTP handlers aren't idempotent: never re-run one after an
			// interruption.
			durable.WithSemantics(durable.AtMostOnce),
			durable.WithRetry(durable.NoRetry()),
		)
	})
}

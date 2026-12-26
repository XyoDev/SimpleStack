package lambdarun

import (
	"context"
	"net/http"
	"testing"

	"github.com/aws/aws-lambda-go/events"
)

func TestHandlerServesFunctionURLEvents(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/items/{id}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Auth", r.Header.Get("Authorization"))
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(r.PathValue("id") + "?" + r.URL.RawQuery))
	})
	resp, err := Handler(mux)(context.Background(), events.APIGatewayV2HTTPRequest{
		RawPath:        "/api/items/42",
		RawQueryString: "full=1",
		Headers:        map[string]string{"authorization": "Bearer t"},
		RequestContext: events.APIGatewayV2HTTPRequestContext{
			HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: "GET", Path: "/api/items/42"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusCreated || resp.Body != "42?full=1" || resp.Headers["X-Auth"] != "Bearer t" {
		t.Fatalf("got %d %q %v", resp.StatusCode, resp.Body, resp.Headers)
	}
}

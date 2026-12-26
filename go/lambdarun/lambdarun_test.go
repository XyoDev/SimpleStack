package lambdarun

import (
	"context"
	"net/http"
	"net/http/httptest"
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

func TestRequireOriginSecret(t *testing.T) {
	var seen string
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Get(OriginSecretHeader)
		w.WriteHeader(http.StatusOK)
	})
	h := RequireOriginSecret(ok, "s3cret")
	for _, tc := range []struct {
		header string
		want   int
	}{
		{"", http.StatusForbidden},
		{"wrong", http.StatusForbidden},
		{"s3cre", http.StatusForbidden},
		{"s3cret", http.StatusOK},
	} {
		r := httptest.NewRequest("GET", "/api/me", nil)
		if tc.header != "" {
			r.Header.Set(OriginSecretHeader, tc.header)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("header %q: got %d, want %d", tc.header, w.Code, tc.want)
		}
	}
	if seen != "" {
		t.Errorf("the app saw the secret header: %q", seen)
	}
	if RequireOriginSecret(ok, "") == nil {
		t.Fatal("nil handler")
	}
}

func TestHandlerChecksOriginSecretFromEnv(t *testing.T) {
	t.Setenv(OriginSecretEnv, "s3cret")
	serve := Handler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	req := func(headers map[string]string) int {
		resp, err := serve(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/api/health",
			Headers: headers,
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: "GET", Path: "/api/health"},
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode
	}
	if got := req(nil); got != http.StatusForbidden {
		t.Errorf("without the header: got %d, want 403", got)
	}
	if got := req(map[string]string{"x-origin-verify": "s3cret"}); got != http.StatusOK {
		t.Errorf("with the header: got %d, want 200", got)
	}
}

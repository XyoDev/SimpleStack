package web

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/XyoDev/SimpleStack/go/auth"
)

func TestHandleWritesErrors(t *testing.T) {
	gin.SetMode(gin.TestMode)
	secret := errors.New("dynamodb: table arn:aws:secret-detail")

	cases := []struct {
		name       string
		err        error
		wantStatus int
		wantMsg    string
		wantLog    string // substring expected in the log, "" for no log line
	}{
		{"bad request", BadRequest("token is required"), 400, "token is required", ""},
		{"not found", NotFound("User not found"), 404, "User not found", ""},
		{"conflict", Conflict("Already exists"), 409, "Already exists", ""},
		{"too large", TooLarge("Request body too large"), 413, "Request body too large", ""},
		{"unauthorized with cause", Unauthorized("Token verification failed", secret), 401,
			"Token verification failed", "level=WARN"},
		{"bad gateway", BadGateway("Upstream failed", secret), 502, "Upstream failed", "level=ERROR"},
		{"wrapped Error", fmt.Errorf("context: %w", NotFound("gone")), 404, "gone", ""},
		{"internal error", fmt.Errorf("lookup user: %w", secret), 500, "Internal error", "level=ERROR"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			log := slog.New(slog.NewTextHandler(&logs, nil))
			r := gin.New()
			r.GET("/x", Handle(log, func(*gin.Context) error { return tc.err }))

			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/x", nil))

			if w.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d", w.Code, tc.wantStatus)
			}
			var body map[string]string
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatalf("body %q: %v", w.Body.String(), err)
			}
			if body["error"] != tc.wantMsg {
				t.Errorf("error = %q, want %q", body["error"], tc.wantMsg)
			}
			if strings.Contains(w.Body.String(), "secret-detail") {
				t.Errorf("response leaked the underlying error: %s", w.Body.String())
			}
			if tc.wantLog == "" {
				if logs.Len() != 0 {
					t.Errorf("unexpected log: %s", logs.String())
				}
			} else if !strings.Contains(logs.String(), tc.wantLog) || !strings.Contains(logs.String(), "secret-detail") {
				t.Errorf("log = %q, want %s with the cause", logs.String(), tc.wantLog)
			}
		})
	}
}

func TestHandleSuccessWritesNothingExtra(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/x", Handle(slog.New(slog.NewTextHandler(io.Discard, nil)), func(c *gin.Context) error {
		c.JSON(http.StatusCreated, gin.H{"ok": true})
		return nil
	}))
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/x", nil))
	if w.Code != http.StatusCreated || w.Body.String() != `{"ok":true}` {
		t.Fatalf("got %d %s", w.Code, w.Body.String())
	}
}

type tokenVerifier struct{}

func (tokenVerifier) Verify(_ context.Context, token string) (*auth.Identity, error) {
	if token != "good" {
		return nil, errors.New("bad token")
	}
	return &auth.Identity{Subject: "s1", Email: "a@b.com"}, nil
}

type user struct{ Name string }

func TestRequireUser(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	load := func(_ context.Context, id *auth.Identity) (*user, error) {
		switch id.Email {
		case "a@b.com":
			return &user{Name: "Ada"}, nil
		default:
			return nil, Unauthorized("User not found", nil)
		}
	}
	r := NewEngine(EngineConfig{Logger: log})
	r.GET("/me", RequireUser(tokenVerifier{}, load, log), func(c *gin.Context) {
		c.String(http.StatusOK, CurrentUser[*user](c).Name)
	})
	r.GET("/open", func(c *gin.Context) {
		if CurrentUser[*user](c) != nil {
			t.Error("CurrentUser outside RequireUser: want nil")
		}
		c.Status(http.StatusNoContent)
	})

	for _, tc := range []struct {
		header string
		want   int
		body   string
	}{
		{"", 401, "Authorization token required"},
		{"Basic good", 401, "Authorization token required"},
		{"Bearer bad", 401, "Unauthorized"},
		{"Bearer good", 200, "Ada"},
	} {
		req := httptest.NewRequest(http.MethodGet, "/me", nil)
		if tc.header != "" {
			req.Header.Set("Authorization", tc.header)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != tc.want || !strings.Contains(w.Body.String(), tc.body) {
			t.Errorf("%q: got %d %s, want %d %s", tc.header, w.Code, w.Body, tc.want, tc.body)
		}
	}

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/open", nil))
	if w.Code != http.StatusNoContent {
		t.Fatalf("/open: %d", w.Code)
	}
}

func TestEngineNotFoundAndCORS(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	r := NewEngine(EngineConfig{Logger: log, CORSOrigins: []string{"https://app.test"}})
	r.GET("/x", func(c *gin.Context) { c.Status(http.StatusOK) })

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/nope", nil))
	if w.Code != http.StatusNotFound || !strings.Contains(w.Body.String(), "Not found") {
		t.Fatalf("404: %d %s", w.Code, w.Body)
	}

	for origin, allowed := range map[string]bool{"https://app.test": true, "https://evil.test": false} {
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		req.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		got := w.Header().Get("Access-Control-Allow-Origin") == origin
		if got != allowed {
			t.Errorf("origin %s: allowed=%v, want %v", origin, got, allowed)
		}
	}
}

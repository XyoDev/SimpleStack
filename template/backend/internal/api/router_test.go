package api

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/XyoDev/SimpleStack/go/auth"
	sharedconfig "github.com/XyoDev/SimpleStack/go/config"

	"example.com/simpleapp/backend/internal/config"
	"example.com/simpleapp/backend/internal/store"
)

// fakeVerifier accepts tokens of the form "valid:<email>".
type fakeVerifier struct{}

func (fakeVerifier) Verify(_ context.Context, token string) (*auth.Identity, error) {
	email, ok := strings.CutPrefix(token, "valid:")
	if !ok {
		return nil, errors.New("bad token")
	}
	return &auth.Identity{Subject: "u-" + email, Email: email}, nil
}

func newTestServer(t *testing.T) http.Handler {
	t.Helper()
	st, err := store.NewSQLite(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return NewRouter(Deps{
		Config:    config.Config{Base: sharedconfig.Base{APIPrefix: "/api", Environment: "test"}},
		Store:     st,
		Verifiers: auth.Verifiers{auth.ProviderCognito: fakeVerifier{}, auth.ProviderGoogle: fakeVerifier{}},
		Logger:    slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

func do(h http.Handler, method, path, body, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestHealthIsPublic(t *testing.T) {
	if rec := do(newTestServer(t), "GET", "/api/health", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("health: got %d", rec.Code)
	}
}

func TestSignupThenMe(t *testing.T) {
	h := newTestServer(t)
	if rec := do(h, "GET", "/api/me", "", "valid:a@b.com"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me before signup: got %d, want 401", rec.Code)
	}
	if rec := do(h, "POST", "/api/signup", `{"token":"valid:a@b.com","authProvider":"cognito"}`, ""); rec.Code != http.StatusCreated {
		t.Fatalf("signup: got %d %s", rec.Code, rec.Body)
	}
	rec := do(h, "GET", "/api/me", "", "valid:a@b.com")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"email":"a@b.com"`) {
		t.Fatalf("me: got %d %s", rec.Code, rec.Body)
	}
}

func TestUnknownRouteIs404(t *testing.T) {
	if rec := do(newTestServer(t), "GET", "/api/nope", "", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("got %d", rec.Code)
	}
}

package accounts

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/XyoDev/SimpleStack/go/auth"
	"github.com/XyoDev/SimpleStack/go/web"
)

// fakeVerifier accepts tokens of the form "valid:<email>". The subject is
// "u-" plus the part before the @, so alice@x.com is user "u-alice".
type fakeVerifier struct{}

func (fakeVerifier) Verify(_ context.Context, token string) (*auth.Identity, error) {
	email, ok := strings.CutPrefix(token, "valid:")
	if !ok {
		return nil, errors.New("bad token")
	}
	local, _, _ := strings.Cut(email, "@")
	return &auth.Identity{Subject: "u-" + local, Email: email, FirstName: "Test", LastName: "User"}, nil
}

func newServer(t *testing.T, verifiers auth.Verifiers) http.Handler {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	users, err := NewSQLite(openSQLite(t))
	if err != nil {
		t.Fatal(err)
	}
	r := web.NewEngine(web.EngineConfig{Logger: log})
	acc := New(users, verifiers, log)
	api := r.Group("/api")
	api.GET("/health", web.Health)
	acc.MountPublic(api)
	authed := api.Group("", acc.RequireUser())
	authed.GET("/me", acc.Me)
	authed.GET("/whoami", func(c *gin.Context) { c.String(http.StatusOK, Current(c).UserID) })
	return r
}

var bothFake = auth.Verifiers{auth.ProviderCognito: fakeVerifier{}, auth.ProviderGoogle: fakeVerifier{}}

func do(t *testing.T, h http.Handler, method, path, body, token string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestSignupLoginMeFlow(t *testing.T) {
	h := newServer(t, bothFake)

	if rec := do(t, h, "GET", "/api/me", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me without token: got %d, want 401", rec.Code)
	}
	if rec := do(t, h, "GET", "/api/me", "", "valid:a@b.com"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me before signup: got %d, want 401", rec.Code)
	}
	if rec := do(t, h, "POST", "/api/login", `{"token":"valid:a@b.com","authProvider":"cognito"}`, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("login before signup: got %d, want 404", rec.Code)
	}

	body := `{"token":"valid:a@b.com","authProvider":"cognito"}`
	if rec := do(t, h, "POST", "/api/signup", body, ""); rec.Code != http.StatusCreated {
		t.Fatalf("first signup: got %d, want 201: %s", rec.Code, rec.Body)
	}
	rec := do(t, h, "POST", "/api/signup", body, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("repeat signup: got %d, want 200", rec.Code)
	}
	var resp map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp["isNew"] != false || resp["email"] != "a@b.com" || resp["userId"] != "u-a" {
		t.Fatalf("repeat signup body: %v", resp)
	}

	if rec := do(t, h, "POST", "/api/login", `{"token":"valid:a@b.com","authProvider":"google"}`, ""); rec.Code != http.StatusOK {
		t.Fatalf("login: got %d", rec.Code)
	}
	if rec := do(t, h, "GET", "/api/me", "", "valid:a@b.com"); rec.Code != http.StatusOK {
		t.Fatalf("me after signup: got %d", rec.Code)
	}
	if rec := do(t, h, "GET", "/api/whoami", "", "valid:a@b.com"); rec.Body.String() != "u-a" {
		t.Fatalf("Current: got %q, want u-a", rec.Body.String())
	}
}

func TestSignupValidation(t *testing.T) {
	h := newServer(t, bothFake)
	cases := map[string]struct {
		body string
		want int
	}{
		"missing fields": {`{"token":"valid:a@b.com"}`, http.StatusBadRequest},
		"bad provider":   {`{"token":"valid:a@b.com","authProvider":"github"}`, http.StatusBadRequest},
		"bad json":       {`{`, http.StatusBadRequest},
		"bad token":      {`{"token":"nope","authProvider":"cognito"}`, http.StatusUnauthorized},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if rec := do(t, h, "POST", "/api/signup", tc.body, ""); rec.Code != tc.want {
				t.Fatalf("got %d, want %d", rec.Code, tc.want)
			}
		})
	}
}

// A userId in the signup body must not decide the account's ID: it comes
// from the verified token only.
func TestSignupIgnoresBodyUserID(t *testing.T) {
	h := newServer(t, bothFake)
	rec := do(t, h, "POST", "/api/signup", `{"token":"valid:mallory@x.com","userId":"u-alice","authProvider":"cognito"}`, "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("signup: %d %s", rec.Code, rec.Body)
	}
	var resp map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp["userId"] != "u-mallory" {
		t.Fatalf("userId = %v, want the token's subject u-mallory", resp["userId"])
	}
}

// With Google sign-in not configured, a Google token is refused, not a panic.
func TestUnconfiguredProviderIsRefused(t *testing.T) {
	h := newServer(t, auth.Verifiers{auth.ProviderCognito: fakeVerifier{}})
	rec := do(t, h, "POST", "/api/signup", `{"token":"valid:a@b.com","authProvider":"google"}`, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("got %d, want 401", rec.Code)
	}
	disabled := auth.NewVerifiers("us-east-1", "", "", "")
	h = newServer(t, disabled)
	if rec := do(t, h, "POST", "/api/signup", `{"token":"valid:a@b.com","authProvider":"cognito"}`, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("disabled cognito: got %d, want 401", rec.Code)
	}
}

func TestHealthIsPublic(t *testing.T) {
	h := newServer(t, bothFake)
	rec := do(t, h, "GET", "/api/health", "", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"ok"`) {
		t.Fatalf("health: %d %s", rec.Code, rec.Body)
	}
}

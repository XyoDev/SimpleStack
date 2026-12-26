package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	testIssuer   = "https://issuer.test"
	testAudience = "client-1"
	testKID      = "k1"
)

// newTestVerifier returns a verifier backed by a local JWKS server, and a
// function that signs claims with the matching key.
func newTestVerifier(t *testing.T) (*jwksVerifier, func(jwt.MapClaims) string) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	b64 := base64.RawURLEncoding.EncodeToString
	jwks, _ := json.Marshal(map[string]any{"keys": []map[string]string{{
		"kty": "RSA", "alg": "RS256", "use": "sig", "kid": testKID,
		"n": b64(key.N.Bytes()), "e": b64(big.NewInt(int64(key.E)).Bytes()),
	}}})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(jwks)
	}))
	t.Cleanup(srv.Close)

	v := &jwksVerifier{jwksURL: srv.URL, issuers: []string{testIssuer}, audience: testAudience}
	sign := func(c jwt.MapClaims) string {
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, c)
		tok.Header["kid"] = testKID
		s, err := tok.SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	return v, sign
}

func claims(overrides map[string]any) jwt.MapClaims {
	c := jwt.MapClaims{
		"iss":            testIssuer,
		"aud":            testAudience,
		"exp":            time.Now().Add(time.Hour).Unix(),
		"sub":            "sub-1",
		"email":          "a@b.com",
		"email_verified": true,
		"given_name":     "Ada",
	}
	for k, v := range overrides {
		if v == nil {
			delete(c, k)
		} else {
			c[k] = v
		}
	}
	return c
}

func TestVerifyAcceptsVerifiedEmail(t *testing.T) {
	v, sign := newTestVerifier(t)
	for name, verified := range map[string]any{"bool": true, "string": "true"} {
		t.Run(name, func(t *testing.T) {
			id, err := v.Verify(context.Background(), sign(claims(map[string]any{"email_verified": verified})))
			if err != nil {
				t.Fatalf("Verify: %v", err)
			}
			if id.Subject != "sub-1" || id.Email != "a@b.com" || id.FirstName != "Ada" {
				t.Fatalf("identity: %+v", id)
			}
		})
	}
}

func TestVerifyRejectsUnverifiedEmail(t *testing.T) {
	v, sign := newTestVerifier(t)
	cases := map[string]any{
		"false":        false,
		"string false": "false",
		"missing":      nil,
		"other string": "yes",
		"number":       1,
	}
	for name, verified := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := v.Verify(context.Background(), sign(claims(map[string]any{"email_verified": verified})))
			if !errors.Is(err, ErrEmailNotVerified) {
				t.Fatalf("err = %v, want ErrEmailNotVerified", err)
			}
		})
	}
}

func TestVerifyRejectsMissingClaims(t *testing.T) {
	v, sign := newTestVerifier(t)
	for name, c := range map[string]jwt.MapClaims{
		"no sub":       claims(map[string]any{"sub": nil}),
		"no email":     claims(map[string]any{"email": nil}),
		"wrong issuer": claims(map[string]any{"iss": "https://evil.test"}),
		"wrong aud":    claims(map[string]any{"aud": "other"}),
		"expired":      claims(map[string]any{"exp": time.Now().Add(-time.Hour).Unix()}),
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := v.Verify(context.Background(), sign(c)); err == nil {
				t.Fatal("want an error")
			}
		})
	}
}

// Package auth verifies Cognito and Google ID tokens. Lambda@Edge already
// checks them in AWS; checking again covers the local server and direct calls
// to the Function URL.
package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/golang-jwt/jwt/v5"
)

type Provider string

const (
	ProviderCognito Provider = "cognito"
	ProviderGoogle  Provider = "google"
)

var ErrNotConfigured = errors.New("auth provider not configured")

// For Google users, the user pool must map email_verified.
var ErrEmailNotVerified = errors.New("invalid token: email not verified")

// flexBool accepts true or "true": some issuers send a string.
type flexBool bool

func (b *flexBool) UnmarshalJSON(data []byte) error {
	var v any
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	switch t := v.(type) {
	case bool:
		*b = flexBool(t)
	case string:
		*b = t == "true"
	default:
		*b = false
	}
	return nil
}

type Identity struct {
	Subject   string
	Email     string
	FirstName string
	LastName  string
}

type Verifier interface {
	Verify(ctx context.Context, token string) (*Identity, error)
}

type idClaims struct {
	jwt.RegisteredClaims
	Email         string   `json:"email"`
	EmailVerified flexBool `json:"email_verified"`
	GivenName     string   `json:"given_name"`
	FamilyName    string   `json:"family_name"`
	TokenUse      string   `json:"token_use"`
}

// The JWKS is fetched on first use, so startup works without network.
type jwksVerifier struct {
	jwksURL  string
	issuers  []string
	audience string
	tokenUse string // "" skips the check: Google tokens have no token_use

	mu sync.Mutex
	kf keyfunc.Keyfunc
}

func (v *jwksVerifier) keyfunc() (keyfunc.Keyfunc, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.kf != nil {
		return v.kf, nil
	}
	// Not the request's context: keyfunc refreshes for the life of the process.
	kf, err := keyfunc.NewDefaultCtx(context.Background(), []string{v.jwksURL})
	if err != nil {
		return nil, fmt.Errorf("load jwks %s: %w", v.jwksURL, err)
	}
	v.kf = kf
	return kf, nil
}

func (v *jwksVerifier) Verify(_ context.Context, token string) (*Identity, error) {
	kf, err := v.keyfunc()
	if err != nil {
		return nil, err
	}
	claims := &idClaims{}
	_, err = jwt.ParseWithClaims(token, claims, kf.Keyfunc,
		jwt.WithValidMethods([]string{"RS256"}),
		jwt.WithAudience(v.audience),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(30*time.Second),
	)
	if err != nil {
		return nil, fmt.Errorf("invalid token: %w", err)
	}
	if !slices.Contains(v.issuers, claims.Issuer) {
		return nil, fmt.Errorf("invalid token: unexpected issuer %q", claims.Issuer)
	}
	if v.tokenUse != "" && claims.TokenUse != v.tokenUse {
		return nil, fmt.Errorf("invalid token: token_use %q, want %q", claims.TokenUse, v.tokenUse)
	}
	if claims.Email == "" {
		return nil, errors.New("invalid token: email not present")
	}
	if claims.Subject == "" {
		return nil, errors.New("invalid token: sub not present")
	}
	// Users are found by email, so an unconfirmed one could be someone else's.
	if !claims.EmailVerified {
		return nil, ErrEmailNotVerified
	}
	return &Identity{
		Subject:   claims.Subject,
		Email:     claims.Email,
		FirstName: claims.GivenName,
		LastName:  claims.FamilyName,
	}, nil
}

func NewCognitoVerifier(region, userPoolID, clientID string) Verifier {
	if userPoolID == "" || clientID == "" {
		return disabled{}
	}
	issuer := fmt.Sprintf("https://cognito-idp.%s.amazonaws.com/%s", region, userPoolID)
	return &jwksVerifier{
		jwksURL:  issuer + "/.well-known/jwks.json",
		issuers:  []string{issuer},
		audience: clientID,
		tokenUse: "id",
	}
}

func NewGoogleVerifier(clientID string) Verifier {
	if clientID == "" {
		return disabled{}
	}
	return &jwksVerifier{
		jwksURL:  "https://www.googleapis.com/oauth2/v3/certs",
		issuers:  []string{"accounts.google.com", "https://accounts.google.com"},
		audience: clientID,
	}
}

type disabled struct{}

func (disabled) Verify(context.Context, string) (*Identity, error) { return nil, ErrNotConfigured }

type Verifiers map[Provider]Verifier

// NewVerifiers disables a provider (ErrNotConfigured) when its IDs are empty.
func NewVerifiers(region, userPoolID, clientID, googleClientID string) Verifiers {
	return Verifiers{
		ProviderCognito: NewCognitoVerifier(region, userPoolID, clientID),
		ProviderGoogle:  NewGoogleVerifier(googleClientID),
	}
}

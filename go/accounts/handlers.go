package accounts

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/XyoDev/SimpleStack/go/auth"
	"github.com/XyoDev/SimpleStack/go/web"
)

// Accounts serves the account routes. Create it with New.
type Accounts struct {
	users     Store
	verifiers auth.Verifiers
	log       *slog.Logger
}

func New(users Store, verifiers auth.Verifiers, log *slog.Logger) *Accounts {
	return &Accounts{users: users, verifiers: verifiers, log: log}
}

// MountPublic adds POST /signup and POST /login (see PublicRoutes).
func (a *Accounts) MountPublic(r gin.IRoutes) {
	r.POST("/signup", web.Handle(a.log, a.signup))
	r.POST("/login", web.Handle(a.log, a.login))
}

// RequireUser verifies the Cognito ID token and loads the registered user by
// email. A valid token for an email that never signed up is a 401.
func (a *Accounts) RequireUser() gin.HandlerFunc {
	return web.RequireUser(a.verifiers[auth.ProviderCognito], a.loadUser, a.log)
}

func (a *Accounts) loadUser(ctx context.Context, id *auth.Identity) (*User, error) {
	u, err := a.users.GetByEmail(ctx, id.Email)
	if errors.Is(err, ErrNotFound) {
		// Valid token, but the user never signed up: 401, not 404.
		return nil, web.Unauthorized("User not found", nil)
	}
	return u, err
}

// Current is the signed-in user on a RequireUser route, else nil.
func Current(c *gin.Context) *User { return web.CurrentUser[*User](c) }

// Me serves GET /me on a RequireUser route.
func (a *Accounts) Me(c *gin.Context) { c.JSON(http.StatusOK, Current(c)) }

// tokenRequest is the signup and login body. Older clients also send a
// userId; it is ignored, because the account's ID must come from the verified
// token. Trusting it would let anyone sign up under another user's ID and
// read that user's data, which is keyed by userId.
type tokenRequest struct {
	Token        string        `json:"token"`
	AuthProvider auth.Provider `json:"authProvider"`
}

type userResponse struct {
	User
	IsNew        *bool         `json:"isNew,omitempty"`
	AuthProvider auth.Provider `json:"authProvider"`
}

func bindTokenRequest(c *gin.Context) (tokenRequest, error) {
	var req tokenRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Token == "" || req.AuthProvider == "" {
		return req, web.BadRequest("token and authProvider are required")
	}
	if req.AuthProvider != auth.ProviderCognito && req.AuthProvider != auth.ProviderGoogle {
		return req, web.BadRequest(`authProvider must be "google" or "cognito"`)
	}
	return req, nil
}

// verify checks the request's token with its provider's verifier.
func (a *Accounts) verify(ctx context.Context, req tokenRequest) (*auth.Identity, error) {
	v, ok := a.verifiers[req.AuthProvider]
	if !ok {
		return nil, web.Unauthorized("Token verification failed", auth.ErrNotConfigured)
	}
	id, err := v.Verify(ctx, req.Token)
	if err != nil {
		return nil, web.Unauthorized("Token verification failed", fmt.Errorf("%s token: %w", req.AuthProvider, err))
	}
	return id, nil
}

// getUser returns (nil, nil) when no user has the email.
func (a *Accounts) getUser(ctx context.Context, email string) (*User, error) {
	u, err := a.users.GetByEmail(ctx, email)
	if errors.Is(err, ErrNotFound) {
		return nil, nil
	}
	return u, err
}

// signup creates the account on first sign-in and returns the existing one
// after that, so the frontend can call it after every hosted-UI login.
func (a *Accounts) signup(c *gin.Context) error {
	req, err := bindTokenRequest(c)
	if err != nil {
		return err
	}
	ctx := c.Request.Context()
	id, err := a.verify(ctx, req)
	if err != nil {
		return err
	}

	existing, err := a.getUser(ctx, id.Email)
	if err != nil {
		return fmt.Errorf("lookup user: %w", err)
	}
	if existing != nil {
		c.JSON(http.StatusOK, newUserResponse(*existing, false, req.AuthProvider))
		return nil
	}

	// The token's subject: Cognito's or Google's stable, unique user ID.
	u := User{UserID: id.Subject, Email: id.Email, FirstName: id.FirstName, LastName: id.LastName}
	err = a.users.Create(ctx, u)
	if errors.Is(err, ErrExists) {
		// Lost a race with a concurrent signup for the same email.
		existing, err := a.getUser(ctx, id.Email)
		if err != nil {
			return fmt.Errorf("lookup user after conflict: %w", err)
		}
		if existing == nil {
			return errors.New("user vanished after create conflict")
		}
		c.JSON(http.StatusOK, newUserResponse(*existing, false, req.AuthProvider))
		return nil
	}
	if err != nil {
		return fmt.Errorf("create user: %w", err)
	}
	c.JSON(http.StatusCreated, newUserResponse(u, true, req.AuthProvider))
	return nil
}

func (a *Accounts) login(c *gin.Context) error {
	req, err := bindTokenRequest(c)
	if err != nil {
		return err
	}
	ctx := c.Request.Context()
	id, err := a.verify(ctx, req)
	if err != nil {
		return err
	}
	u, err := a.getUser(ctx, id.Email)
	if err != nil {
		return fmt.Errorf("lookup user: %w", err)
	}
	if u == nil {
		return web.NotFound("User not found")
	}
	c.JSON(http.StatusOK, userResponse{User: *u, AuthProvider: req.AuthProvider})
	return nil
}

func newUserResponse(u User, isNew bool, p auth.Provider) userResponse {
	return userResponse{User: u, IsNew: &isNew, AuthProvider: p}
}

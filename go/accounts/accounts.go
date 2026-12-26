// Package accounts is the user account flow every SimpleStack app shares:
// sign up and log in with a Cognito or Google ID token, GET /me, and the
// middleware that loads the signed-in user, over a user store with SQLite
// (local server) and DynamoDB (Lambda) implementations.
//
//	acc := accounts.New(users, verifiers, log)
//	api := engine.Group(cfg.APIPrefix)
//	acc.MountPublic(api)               // POST /signup, POST /login
//	authed := api.Group("", acc.RequireUser())
//	authed.GET("/me", acc.Me)
//	// in handlers: u := accounts.Current(c)
package accounts

import (
	"context"
	"errors"
)

var (
	ErrNotFound = errors.New("not found")
	ErrExists   = errors.New("already exists")
)

// PublicRoutes are the routes MountPublic adds, relative to the API prefix.
// They must also be public at the edge (DEFAULT_PUBLIC_API_PATHS in the CDK
// AppStack lists them with the /api prefix).
var PublicRoutes = []string{"/signup", "/login"}

// User is a registered account, keyed by email.
type User struct {
	UserID    string `json:"userId" dynamodbav:"userId"`
	Email     string `json:"email" dynamodbav:"email"`
	FirstName string `json:"firstName" dynamodbav:"firstName"`
	LastName  string `json:"lastName" dynamodbav:"lastName"`
}

// Store persists users. NewSQLite and NewDynamo implement it.
type Store interface {
	// GetByEmail returns ErrNotFound if no user has the email.
	GetByEmail(ctx context.Context, email string) (*User, error)
	// Create inserts u and returns ErrExists if the email is already taken.
	Create(ctx context.Context, u User) error
}

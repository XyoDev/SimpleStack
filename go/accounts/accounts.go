// Package accounts has sign-up, login and GET /me with Cognito or Google ID
// tokens, over a SQLite or DynamoDB user store.
package accounts

import (
	"context"
	"errors"
)

var (
	ErrNotFound = errors.New("not found")
	ErrExists   = errors.New("already exists")
)

// PublicRoutes must also be public at the edge (DEFAULT_PUBLIC_API_PATHS in
// cdk/app-stack.ts).
var PublicRoutes = []string{"/signup", "/login"}

type User struct {
	UserID    string `json:"userId" dynamodbav:"userId"`
	Email     string `json:"email" dynamodbav:"email"`
	FirstName string `json:"firstName" dynamodbav:"firstName"`
	LastName  string `json:"lastName" dynamodbav:"lastName"`
}

type Store interface {
	// ErrNotFound if no user has the email.
	GetByEmail(ctx context.Context, email string) (*User, error)
	// ErrExists if the email is taken.
	Create(ctx context.Context, u User) error
}

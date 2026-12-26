package accounts

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

type sqliteStore struct{ db *sql.DB }

// NewSQLite stores users in the "user" table of db, creating it if needed.
// The app owns db (and closes it); open it with any database/sql SQLite
// driver, e.g. modernc.org/sqlite, which keeps builds CGO_ENABLED=0.
func NewSQLite(db *sql.DB) (Store, error) {
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS user (
		email     TEXT PRIMARY KEY,
		userId    TEXT NOT NULL,
		firstName TEXT NOT NULL DEFAULT '',
		lastName  TEXT NOT NULL DEFAULT ''
	)`); err != nil {
		return nil, fmt.Errorf("migrate user table: %w", err)
	}
	return &sqliteStore{db: db}, nil
}

func (s *sqliteStore) GetByEmail(ctx context.Context, email string) (*User, error) {
	u := &User{}
	err := s.db.QueryRowContext(ctx,
		`SELECT userId, email, firstName, lastName FROM user WHERE email = ?`, email,
	).Scan(&u.UserID, &u.Email, &u.FirstName, &u.LastName)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return u, nil
}

func (s *sqliteStore) Create(ctx context.Context, u User) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO user (userId, email, firstName, lastName) VALUES (?, ?, ?, ?)`,
		u.UserID, u.Email, u.FirstName, u.LastName)
	if err != nil && strings.Contains(err.Error(), "UNIQUE constraint failed") {
		return ErrExists
	}
	return err
}

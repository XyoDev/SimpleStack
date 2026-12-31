// Package store persists the app's data: SQLite locally, DynamoDB in Lambda.
// Add new data to both.
package store

import (
	"context"
	"database/sql"
	"fmt"

	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	_ "modernc.org/sqlite" // pure Go, so builds stay CGO_ENABLED=0

	"github.com/XyoDev/SimpleStack/go/accounts"

	"example.com/simpleapp/backend/internal/config"
)

type Store struct {
	Users accounts.Store
	close func() error
}

func (s *Store) Close() error { return s.close() }

func New(ctx context.Context, cfg config.Config) (*Store, error) {
	switch cfg.Store {
	case "sqlite":
		return NewSQLite(cfg.SQLitePath)
	case "dynamodb":
		if cfg.UsersTable == "" {
			return nil, fmt.Errorf("STORE=dynamodb needs USERS_TABLE")
		}
		awsCfg, err := awsconfig.LoadDefaultConfig(ctx)
		if err != nil {
			return nil, fmt.Errorf("load aws config: %w", err)
		}
		client := dynamodb.NewFromConfig(awsCfg)
		return &Store{
			Users: accounts.NewDynamo(client, cfg.UsersTable),
			close: func() error { return nil },
		}, nil
	default:
		return nil, fmt.Errorf("unknown STORE %q (want sqlite or dynamodb)", cfg.Store)
	}
}

func NewSQLite(path string) (*Store, error) {
	db, err := sql.Open("sqlite", fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)", path))
	if err != nil {
		return nil, err
	}
	users, err := accounts.NewSQLite(db)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &Store{Users: users, close: db.Close}, nil
}

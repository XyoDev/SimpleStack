package accounts

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"sync"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	_ "modernc.org/sqlite"
)

func openSQLite(t *testing.T) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

// Both stores run the same contract tests.
func stores(t *testing.T) map[string]Store {
	t.Helper()
	sqlite, err := NewSQLite(openSQLite(t))
	if err != nil {
		t.Fatal(err)
	}
	return map[string]Store{
		"sqlite":   sqlite,
		"dynamodb": NewDynamo(newFakeDynamo(), "users"),
	}
}

func TestStoreContract(t *testing.T) {
	ctx := context.Background()
	for name, s := range stores(t) {
		t.Run(name, func(t *testing.T) {
			if _, err := s.GetByEmail(ctx, "a@b.com"); !errors.Is(err, ErrNotFound) {
				t.Fatalf("missing user: got %v, want ErrNotFound", err)
			}
			u := User{UserID: "u1", Email: "a@b.com", FirstName: "A", LastName: "B"}
			if err := s.Create(ctx, u); err != nil {
				t.Fatal(err)
			}
			if err := s.Create(ctx, User{UserID: "u2", Email: "a@b.com"}); !errors.Is(err, ErrExists) {
				t.Fatalf("duplicate email: got %v, want ErrExists", err)
			}
			got, err := s.GetByEmail(ctx, "a@b.com")
			if err != nil || *got != u {
				t.Fatalf("got %+v, %v; want %+v", got, err, u)
			}
		})
	}
}

func TestSQLiteMigrationIsIdempotent(t *testing.T) {
	db := openSQLite(t)
	s, err := NewSQLite(db)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Create(context.Background(), User{UserID: "u1", Email: "a@b.com"}); err != nil {
		t.Fatal(err)
	}
	s, err = NewSQLite(db) // reopen: the table and its rows stay
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetByEmail(context.Background(), "a@b.com"); err != nil {
		t.Fatalf("after reopen: %v", err)
	}
}

func TestDynamoErrorsPropagate(t *testing.T) {
	f := newFakeDynamo()
	f.err = errors.New("throttled")
	s := NewDynamo(f, "users")
	if _, err := s.GetByEmail(context.Background(), "a@b.com"); err == nil || errors.Is(err, ErrNotFound) {
		t.Fatalf("GetByEmail: got %v, want the client error", err)
	}
	if err := s.Create(context.Background(), User{Email: "a@b.com"}); err == nil || errors.Is(err, ErrExists) {
		t.Fatalf("Create: got %v, want the client error", err)
	}
}

// fakeDynamo is an in-memory users table keyed by "email". It understands
// the one condition the store uses, attribute_not_exists(email).
type fakeDynamo struct {
	mu    sync.Mutex
	items map[string]map[string]types.AttributeValue
	err   error
}

func newFakeDynamo() *fakeDynamo {
	return &fakeDynamo{items: map[string]map[string]types.AttributeValue{}}
}

func email(item map[string]types.AttributeValue) string {
	v, _ := item["email"].(*types.AttributeValueMemberS)
	if v == nil {
		return ""
	}
	return v.Value
}

func (f *fakeDynamo) GetItem(_ context.Context, in *dynamodb.GetItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	return &dynamodb.GetItemOutput{Item: f.items[email(in.Key)]}, nil
}

func (f *fakeDynamo) PutItem(_ context.Context, in *dynamodb.PutItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	key := email(in.Item)
	if in.ConditionExpression != nil {
		if *in.ConditionExpression != "attribute_not_exists(email)" {
			return nil, errors.New("fake: unsupported condition " + *in.ConditionExpression)
		}
		if _, exists := f.items[key]; exists {
			return nil, &types.ConditionalCheckFailedException{}
		}
	}
	f.items[key] = in.Item
	return &dynamodb.PutItemOutput{}, nil
}

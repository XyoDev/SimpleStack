package config

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestLoadEnvFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.env")
	content := "# comment\n\nCOGNITO_USER_POOL_ID=us-east-1_abc\nexport COGNITO_CLIENT_ID=\"client\"\nPORT=9999\nEMPTY=\n"
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PORT", "7000") // already set: must win
	t.Setenv("COGNITO_USER_POOL_ID", "")
	os.Unsetenv("COGNITO_USER_POOL_ID")
	t.Setenv("COGNITO_CLIENT_ID", "")
	os.Unsetenv("COGNITO_CLIENT_ID")

	if err := LoadEnvFile(path); err != nil {
		t.Fatal(err)
	}
	c := LoadBase()
	if c.CognitoUserPoolID != "us-east-1_abc" || c.CognitoClientID != "client" || c.Port != "7000" {
		t.Fatalf("got pool=%q client=%q port=%q", c.CognitoUserPoolID, c.CognitoClientID, c.Port)
	}
}

func TestLoadEnvFileRejectsBadLines(t *testing.T) {
	path := filepath.Join(t.TempDir(), "bad.env")
	if err := os.WriteFile(path, []byte("OK=1\nnot a setting\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := LoadEnvFile(path); err == nil {
		t.Fatal("want an error for a line without =")
	}
}

func TestDefaults(t *testing.T) {
	for _, k := range []string{"PORT", "API_PREFIX", "STORE", "APP_ENV", "CORS_ORIGIN"} {
		t.Setenv(k, "")
	}
	c := LoadBase()
	if c.Port != "8080" || c.APIPrefix != "/api" || c.Store != "sqlite" || c.IsProduction() {
		t.Fatalf("defaults: %+v", c)
	}
}

func TestSplitList(t *testing.T) {
	got := SplitList(" https://a.test, ,https://b.test ,")
	want := []string{"https://a.test", "https://b.test"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
	if SplitList("") != nil {
		t.Fatal("empty input: want nil")
	}
}

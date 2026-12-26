// Package serverrun runs an http.Handler as a plain HTTP server, for local
// development (`npm run dev` starts it) or any box outside Lambda.
package serverrun

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"github.com/XyoDev/SimpleStack/go/config"
)

// LoadEnvFlag parses the -env flag and loads that dotenv file into the
// environment (variables already set win), so config.LoadBase sees it:
//
//	go run ./cmd/server -env ../env/local.env
func LoadEnvFlag() error {
	envFile := flag.String("env", "", "dotenv file to load, e.g. ../env/local.env")
	flag.Parse()
	if *envFile == "" {
		return nil
	}
	if err := config.LoadEnvFile(*envFile); err != nil {
		return fmt.Errorf("env file: %w", err)
	}
	return nil
}

// SignalContext is cancelled on SIGINT or SIGTERM.
func SignalContext() (context.Context, context.CancelFunc) {
	return signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
}

// Run serves h on addr (e.g. ":8080") until ctx is cancelled, then shuts
// down gracefully, giving in-flight requests up to 15 seconds.
func Run(ctx context.Context, addr string, h http.Handler, log *slog.Logger) error {
	srv := &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 10 * time.Second,
	}
	errc := make(chan error, 1)
	go func() {
		log.Info("listening", "addr", addr)
		errc <- srv.ListenAndServe()
	}()

	select {
	case err := <-errc:
		return fmt.Errorf("listen: %w", err)
	case <-ctx.Done():
	}
	log.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	if err := <-errc; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

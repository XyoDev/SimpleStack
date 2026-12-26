// Package web holds the Gin plumbing every SimpleStack API shares: an engine
// with logging and CORS, handlers that return errors, client-safe error
// responses, the health route, and token-checking middleware.
package web

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Error is an error with an HTTP status and a client-safe message. Err is the
// underlying cause: it is logged, never sent to the client.
type Error struct {
	Status int
	Msg    string
	Err    error
}

func (e *Error) Error() string {
	if e.Err == nil {
		return fmt.Sprintf("%d %s", e.Status, e.Msg)
	}
	return fmt.Sprintf("%d %s: %v", e.Status, e.Msg, e.Err)
}

func (e *Error) Unwrap() error { return e.Err }

// NewError returns an *Error. err may be nil.
func NewError(status int, msg string, err error) error {
	return &Error{Status: status, Msg: msg, Err: err}
}

func BadRequest(msg string) error { return NewError(http.StatusBadRequest, msg, nil) }

func Unauthorized(msg string, err error) error {
	return NewError(http.StatusUnauthorized, msg, err)
}

func Forbidden(msg string) error { return NewError(http.StatusForbidden, msg, nil) }

func NotFound(msg string) error { return NewError(http.StatusNotFound, msg, nil) }

func Conflict(msg string) error { return NewError(http.StatusConflict, msg, nil) }

func TooLarge(msg string) error { return NewError(http.StatusRequestEntityTooLarge, msg, nil) }

// FailedDependency reports a missing prerequisite, such as an unlinked account.
func FailedDependency(msg string) error { return NewError(http.StatusFailedDependency, msg, nil) }

// BadGateway reports a failed upstream service. err is logged.
func BadGateway(msg string, err error) error { return NewError(http.StatusBadGateway, msg, err) }

// HandlerFunc is a Gin handler that reports failures by returning an error
// instead of writing the error response itself. On success it writes its own
// response and returns nil.
type HandlerFunc func(*gin.Context) error

// Handle adapts a HandlerFunc to Gin, writing any returned error with
// WriteError.
func Handle(log *slog.Logger, fn HandlerFunc) gin.HandlerFunc {
	return func(c *gin.Context) {
		if err := fn(c); err != nil {
			WriteError(c, log, err)
		}
	}
}

// WriteError aborts the request with a JSON {"error": msg} body.
//   - *Error (also wrapped): its status and message.
//   - anything else: 500 "Internal error"; the details only go to the log.
func WriteError(c *gin.Context, log *slog.Logger, err error) {
	var he *Error
	if !errors.As(err, &he) {
		he = &Error{Status: http.StatusInternalServerError, Msg: "Internal error", Err: err}
	}

	switch {
	case he.Status >= 500:
		log.Error("request failed", "method", c.Request.Method, "path", c.FullPath(), "error", he.Err)
	case he.Err != nil:
		log.Warn("request rejected", "method", c.Request.Method, "path", c.FullPath(),
			"status", he.Status, "error", he.Err)
	}
	c.AbortWithStatusJSON(he.Status, gin.H{"error": he.Msg})
}

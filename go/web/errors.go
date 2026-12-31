// Package web holds the Gin plumbing every app shares.
package web

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Error has a client-safe Message; Err is only logged.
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

func FailedDependency(msg string) error { return NewError(http.StatusFailedDependency, msg, nil) }

func BadGateway(msg string, err error) error { return NewError(http.StatusBadGateway, msg, err) }

// HandlerFunc returns an error instead of writing the error response.
type HandlerFunc func(*gin.Context) error

// Handle adapts a HandlerFunc to Gin.
func Handle(log *slog.Logger, fn HandlerFunc) gin.HandlerFunc {
	return func(c *gin.Context) {
		if err := fn(c); err != nil {
			WriteError(c, log, err)
		}
	}
}

// WriteError sends an *Error's status and message; any other error is a 500
// with its details only in the log.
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

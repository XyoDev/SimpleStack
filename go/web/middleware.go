package web

import (
	"context"
	"fmt"
	"log/slog"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/XyoDev/SimpleStack/go/auth"
)

const userKey = "simplestack.user"

// LoadUser turns a verified token identity into the app's user. Return a
// *Error (for example Unauthorized("User not found", nil)) to reject the
// request with that status; any other error is a 500.
type LoadUser[U any] func(ctx context.Context, id *auth.Identity) (U, error)

// RequireUser verifies the bearer ID token, loads the user with load, and
// stores it for CurrentUser. Requests without a valid token get a 401.
func RequireUser[U any](v auth.Verifier, load LoadUser[U], log *slog.Logger) gin.HandlerFunc {
	authenticate := func(c *gin.Context) (U, error) {
		var zero U
		token, ok := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
		if !ok || token == "" {
			return zero, Unauthorized("Authorization token required", nil)
		}
		id, err := v.Verify(c.Request.Context(), token)
		if err != nil {
			return zero, Unauthorized("Unauthorized", fmt.Errorf("verify token: %w", err))
		}
		u, err := load(c.Request.Context(), id)
		if err != nil {
			return zero, fmt.Errorf("load user: %w", err)
		}
		return u, nil
	}

	return func(c *gin.Context) {
		u, err := authenticate(c)
		if err != nil {
			WriteError(c, log, err)
			return
		}
		c.Set(userKey, u)
		c.Next()
	}
}

// CurrentUser returns the user RequireUser stored, or the zero value outside
// a RequireUser route.
func CurrentUser[U any](c *gin.Context) U {
	u, _ := c.Get(userKey)
	user, _ := u.(U)
	return user
}

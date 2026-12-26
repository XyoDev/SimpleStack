package web

import (
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"

	"github.com/XyoDev/SimpleStack/go/version"
)

// EngineConfig configures NewEngine.
type EngineConfig struct {
	// Production switches Gin to release mode.
	Production bool
	// CORSOrigins is the allow-list; empty allows every origin, which is only
	// appropriate for local development. In AWS the site and API share one
	// CloudFront domain, so CORS doesn't come into play there.
	CORSOrigins []string
	Logger      *slog.Logger
}

// NewEngine returns a Gin engine with panic recovery, one JSON log line per
// request, CORS, and a JSON 404 for unknown routes. Both entry points
// (cmd/server and cmd/lambda) serve it, so behaviour is identical in both.
func NewEngine(cfg EngineConfig) *gin.Engine {
	if cfg.Production {
		gin.SetMode(gin.ReleaseMode)
	}
	r := gin.New()
	r.Use(gin.Recovery(), RequestLogger(cfg.Logger))

	corsCfg := cors.Config{
		AllowMethods:     []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Authorization", "Content-Type"},
		AllowCredentials: true,
		MaxAge:           12 * time.Hour,
	}
	if len(cfg.CORSOrigins) == 0 {
		corsCfg.AllowOriginFunc = func(string) bool { return true }
	} else {
		corsCfg.AllowOrigins = cfg.CORSOrigins
	}
	r.Use(cors.New(corsCfg))

	r.NoRoute(func(c *gin.Context) {
		c.JSON(http.StatusNotFound, gin.H{"error": "Not found"})
	})
	return r
}

// RequestLogger logs method, route, status and duration of each request.
func RequestLogger(log *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		// FullPath is the route pattern (/api/items/:id), so IDs and tokens
		// in paths never reach the logs.
		path := c.FullPath()
		if path == "" {
			path = "(no route)"
		}
		log.Info("request",
			"method", c.Request.Method,
			"path", path,
			"status", c.Writer.Status(),
			"duration_ms", time.Since(start).Milliseconds(),
		)
	}
}

// Health reports the running build: GET /api/health. It must be public: the
// CDK AppStack allow-lists /api/health at the edge.
func Health(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":    "ok",
		"version":   version.Version,
		"buildTime": version.BuildTime,
		"runtime":   version.Runtime,
	})
}

// NewLogger returns the JSON logger every app uses, on stdout (CloudWatch in
// Lambda), tagged with the build.
func NewLogger() *slog.Logger {
	return slog.New(slog.NewJSONHandler(os.Stdout, nil)).With(
		"version", version.Version, "runtime", version.Runtime)
}

package reports

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/reports.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /reasons", getReasonsHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("POST /public", postPublicHandler)
	mux.HandleFunc("GET /status/{token}", getStatusTokenHandler)

	return mux
}

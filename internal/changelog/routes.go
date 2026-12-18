package changelog

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/changelog.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /unseen", getUnseenHandler)
	mux.HandleFunc("PUT /seen", putSeenHandler)

	return mux
}

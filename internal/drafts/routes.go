package drafts

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/drafts.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("PUT /{id}", putIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

package changelog

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/changelog.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /unreleased", getUnreleasedHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("POST /releases", postReleasesHandler)
	mux.HandleFunc("PATCH /{id}", patchIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

package contact

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/contact.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("PATCH /{id}", patchIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

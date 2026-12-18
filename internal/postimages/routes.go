package postimages

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/post-images.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("GET /{id}", getIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

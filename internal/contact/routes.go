package contact

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/contact.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("POST /{$}", postRootHandler)

	return mux
}

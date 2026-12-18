package appeals

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/appeals.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{id}/resolve", postIDResolveHandler)

	return mux
}

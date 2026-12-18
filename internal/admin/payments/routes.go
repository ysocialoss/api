package payments

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/payments.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("PATCH /{id}", patchIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

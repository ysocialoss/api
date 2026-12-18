package invites

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/invites.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)
	mux.HandleFunc("POST /redeem", postRedeemHandler)
	mux.HandleFunc("GET /{code}", getCodeHandler)

	return mux
}

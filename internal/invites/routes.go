package invites

import "net/http"

// Routes is mounted at /api/invites.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)
	mux.HandleFunc("POST /redeem", postRedeemHandler)
	mux.HandleFunc("GET /{code}", getCodeHandler)

	return mux
}

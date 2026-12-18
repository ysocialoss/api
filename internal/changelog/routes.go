package changelog

import "net/http"

// Routes is mounted at /api/changelog.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /unseen", getUnseenHandler)
	mux.HandleFunc("PUT /seen", putSeenHandler)

	return mux
}

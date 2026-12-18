package search

import "net/http"

// Routes is mounted at /api/search.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)

	return mux
}

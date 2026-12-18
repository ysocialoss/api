package paints

import "net/http"

// Routes is mounted at /api/paints.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("PUT /me", putMeHandler)

	return mux
}

package celebrations

import "net/http"

// Routes is mounted at /api/celebrations.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)

	return mux
}

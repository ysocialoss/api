package live

import "net/http"

// Routes is mounted at /api/live.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)

	return mux
}

package topics

import "net/http"

// Routes is mounted at /api/topics.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /{name}", getNameHandler)

	return mux
}

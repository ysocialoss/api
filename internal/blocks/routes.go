package blocks

import "net/http"

// Routes is mounted at /api/blocks.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("PUT /{handle}", putHandleHandler)
	mux.HandleFunc("DELETE /{handle}", deleteHandleHandler)

	return mux
}

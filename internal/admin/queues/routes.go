package queues

import "net/http"

// Routes is mounted at /api/admin/queues.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)

	return mux
}

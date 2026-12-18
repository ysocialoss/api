package system

import "net/http"

// Routes is mounted at /api/admin/system.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)

	return mux
}

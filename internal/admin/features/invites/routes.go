package invites

import "net/http"

// Routes is mounted at /api/admin/features/invites.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("PUT /{$}", putRootHandler)

	return mux
}

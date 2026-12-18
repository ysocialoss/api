package appeals

import "net/http"

// Routes is mounted at /api/admin/appeals.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{id}/resolve", postIDResolveHandler)

	return mux
}

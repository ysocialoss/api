package contact

import "net/http"

// Routes is mounted at /api/contact.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("POST /{$}", postRootHandler)

	return mux
}

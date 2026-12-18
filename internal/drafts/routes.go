package drafts

import "net/http"

// Routes is mounted at /api/drafts.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("PUT /{id}", putIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

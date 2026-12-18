package postimages

import "net/http"

// Routes is mounted at /api/post-images.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("GET /{id}", getIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

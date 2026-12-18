package gifs

import "net/http"

// Routes is mounted at /api/gifs.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /media", getMediaHandler)

	return mux
}

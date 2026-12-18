package gifs

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/gifs.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /media", getMediaHandler)

	return mux
}

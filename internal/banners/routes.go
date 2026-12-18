package banners

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/banners.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("POST /gifs/search", postGifsSearchHandler)
	mux.HandleFunc("POST /gifs", postGifsHandler)
	mux.HandleFunc("PUT /me", putMeHandler)
	mux.HandleFunc("DELETE /me", deleteMeHandler)
	mux.HandleFunc("GET /{file}", getFileHandler)

	return mux
}

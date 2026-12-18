package banners

import "net/http"

// Routes is mounted at /api/banners.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("POST /gifs/search", postGifsSearchHandler)
	mux.HandleFunc("POST /gifs", postGifsHandler)
	mux.HandleFunc("PUT /me", putMeHandler)
	mux.HandleFunc("DELETE /me", deleteMeHandler)
	mux.HandleFunc("GET /{file}", getFileHandler)

	return mux
}

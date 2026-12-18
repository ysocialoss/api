package avatars

import "net/http"

// Routes is mounted at /api/avatars.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("PUT /me", putMeHandler)
	mux.HandleFunc("GET /recent", getRecentHandler)
	mux.HandleFunc("POST /recent/{file}", postRecentFileHandler)
	mux.HandleFunc("DELETE /recent/{file}", deleteRecentFileHandler)
	mux.HandleFunc("GET /{file}", getFileHandler)

	return mux
}

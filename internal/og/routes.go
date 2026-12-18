package og

import "net/http"

// Routes is mounted at /api/og.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /posts/{id}", getPostsIDHandler)
	mux.HandleFunc("GET /profiles/{handle}", getProfilesHandleHandler)
	mux.HandleFunc("GET /events/{slug}", getEventsSlugHandler)

	return mux
}

package feed

import "net/http"

// Routes is mounted at /api/feed.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("POST /events", postEventsHandler)
	mux.HandleFunc("GET /following", getFollowingHandler)
	mux.HandleFunc("GET /preferences", getPreferencesHandler)
	mux.HandleFunc("PATCH /preferences", patchPreferencesHandler)
	mux.HandleFunc("POST /reset", postResetHandler)

	return mux
}

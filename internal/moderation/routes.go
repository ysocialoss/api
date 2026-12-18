package moderation

import "net/http"

// Routes is mounted at /api/moderation.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /notices", getNoticesHandler)
	mux.HandleFunc("POST /notices/seen", postNoticesSeenHandler)
	mux.HandleFunc("GET /decisions/{id}", getDecisionsIDHandler)
	mux.HandleFunc("POST /decisions/{id}/appeal", postDecisionsIDAppealHandler)

	return mux
}

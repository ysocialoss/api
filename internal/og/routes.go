package og

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/og.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /posts/{id}", getPostsIDHandler)
	mux.HandleFunc("GET /profiles/{handle}", getProfilesHandleHandler)
	mux.HandleFunc("GET /events/{slug}", getEventsSlugHandler)

	return mux
}

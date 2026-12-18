package feed

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// postEventsHandler handles POST /api/feed/events (auth: user).
// Port of api/src/feed.ts:19.
func postEventsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getFollowingHandler handles GET /api/feed/following (auth: approved user).
// Port of api/src/feed.ts:25.
func getFollowingHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPreferencesHandler handles GET /api/feed/preferences (auth: approved user).
// Port of api/src/feed.ts:38.
func getPreferencesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchPreferencesHandler handles PATCH /api/feed/preferences (auth: user).
// Port of api/src/feed.ts:44.
func patchPreferencesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postResetHandler handles POST /api/feed/reset (auth: user).
// Port of api/src/feed.ts:62.
func postResetHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

package moderation

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getNoticesHandler handles GET /api/moderation/notices (auth: session).
// Port of api/src/moderation.ts:101.
func getNoticesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postNoticesSeenHandler handles POST /api/moderation/notices/seen (auth: session, origin check).
// Port of api/src/moderation.ts:123.
func postNoticesSeenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getDecisionsIDHandler handles GET /api/moderation/decisions/{id} (auth: session).
// Port of api/src/moderation.ts:138.
func getDecisionsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postDecisionsIDAppealHandler handles POST /api/moderation/decisions/{id}/appeal (auth: session, origin check).
// Port of api/src/moderation.ts:149.
func postDecisionsIDAppealHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

package changelog

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/changelog (auth: public).
// Port of api/src/changelog.ts:27.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getUnseenHandler handles GET /api/changelog/unseen (auth: optional viewer).
// Port of api/src/changelog.ts:42.
func getUnseenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putSeenHandler handles PUT /api/changelog/seen (auth: user).
// Port of api/src/changelog.ts:56.
func putSeenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

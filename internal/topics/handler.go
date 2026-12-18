package topics

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/topics (auth: public).
// Port of api/src/topics.ts:53.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getNameHandler handles GET /api/topics/{name} (auth: public).
// Port of api/src/topics.ts:86.
func getNameHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

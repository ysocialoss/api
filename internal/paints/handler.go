package paints

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/paints (auth: optional viewer).
// Port of api/src/paints.ts:32.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putMeHandler handles PUT /api/paints/me (auth: profile owner).
// Port of api/src/paints.ts:48.
func putMeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

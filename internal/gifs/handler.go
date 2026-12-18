package gifs

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getMediaHandler handles GET /api/gifs/media (auth: public).
// Port of api/src/gif-media.ts:10.
func getMediaHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

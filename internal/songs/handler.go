package songs

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getSearchHandler handles GET /api/songs/search (auth: approved user).
// Port of api/src/songs.ts:162.
func getSearchHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDSelectHandler handles POST /api/songs/{id}/select (auth: approved user).
// Port of api/src/songs.ts:174.
func postIDSelectHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDHandler handles GET /api/songs/{id} (auth: public).
// Port of api/src/songs.ts:182.
func getIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getCoversHashHandler handles GET /api/songs/covers/{hash} (auth: public).
// Port of api/src/songs.ts:191.
func getCoversHashHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDPreviewHandler handles GET /api/songs/{id}/preview (auth: public).
// Port of api/src/songs.ts:239.
func getIDPreviewHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

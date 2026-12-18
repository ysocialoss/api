package avatars

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// putMeHandler handles PUT /api/avatars/me (auth: profile owner).
// Port of api/src/avatars.ts:22.
func putMeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getRecentHandler handles GET /api/avatars/recent (auth: user).
// Port of api/src/avatars.ts:42.
func getRecentHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRecentFileHandler handles POST /api/avatars/recent/{file} (auth: profile owner).
// Port of api/src/avatars.ts:64.
func postRecentFileHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteRecentFileHandler handles DELETE /api/avatars/recent/{file} (auth: profile owner).
// Port of api/src/avatars.ts:70.
func deleteRecentFileHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getFileHandler handles GET /api/avatars/{file} (auth: optional viewer).
// Port of api/src/avatars.ts:75.
func getFileHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

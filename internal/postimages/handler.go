package postimages

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// postRootHandler handles POST /api/post-images (auth: user).
// Port of api/src/post-images.ts:126.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDHandler handles GET /api/post-images/{id} (auth: optional viewer).
// Port of api/src/post-images.ts:151.
func getIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/post-images/{id} (auth: user).
// Port of api/src/post-images.ts:169.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

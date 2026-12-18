package drafts

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/drafts (auth: approved user).
// Port of api/src/post-drafts.ts:91.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRootHandler handles POST /api/drafts (auth: approved user).
// Port of api/src/post-drafts.ts:169.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putIDHandler handles PUT /api/drafts/{id} (auth: approved user).
// Port of api/src/post-drafts.ts:176.
func putIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/drafts/{id} (auth: approved user).
// Port of api/src/post-drafts.ts:185.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

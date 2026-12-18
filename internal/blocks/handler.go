package blocks

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/blocks (auth: user).
// Port of api/src/blocks.ts:54.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putHandleHandler handles PUT /api/blocks/{handle} (auth: user).
// Port of api/src/blocks.ts:92.
func putHandleHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteHandleHandler handles DELETE /api/blocks/{handle} (auth: user).
// Port of api/src/blocks.ts:95.
func deleteHandleHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

package github

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/github (auth: approved user).
// Port of api/src/github.ts:26.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postConnectHandler handles POST /api/github/connect (auth: user).
// Port of api/src/github.ts:33.
func postConnectHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getCallbackHandler handles GET /api/github/callback (auth: approved user).
// Port of api/src/github.ts:61.
func getCallbackHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchRootHandler handles PATCH /api/github (auth: user).
// Port of api/src/github.ts:120.
func patchRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteRootHandler handles DELETE /api/github (auth: user).
// Port of api/src/github.ts:130.
func deleteRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRefreshHandler handles POST /api/github/refresh (auth: user).
// Port of api/src/github.ts:140.
func postRefreshHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

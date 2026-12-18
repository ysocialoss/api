package invites

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/invites (auth: session).
// Port of api/src/invites.ts:46.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRootHandler handles POST /api/invites (auth: user).
// Port of api/src/invites.ts:86.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/invites/{id} (auth: user).
// Port of api/src/invites.ts:113.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRedeemHandler handles POST /api/invites/redeem (auth: session, origin check).
// Port of api/src/invites.ts:127.
func postRedeemHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getCodeHandler handles GET /api/invites/{code} (auth: public).
// Port of api/src/invites.ts:146.
func getCodeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

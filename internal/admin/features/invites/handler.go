package invites

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/features/invites (auth: staff).
// Port of api/src/admin-feature-invites.ts:28.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putRootHandler handles PUT /api/admin/features/invites (auth: admin (write)).
// Port of api/src/admin-feature-invites.ts:33.
func putRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

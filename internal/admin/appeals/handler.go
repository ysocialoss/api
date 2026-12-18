package appeals

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/appeals (auth: staff).
// Port of api/src/moderation.ts:177.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDResolveHandler handles POST /api/admin/appeals/{id}/resolve (auth: staff (write)).
// Port of api/src/moderation.ts:216.
func postIDResolveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

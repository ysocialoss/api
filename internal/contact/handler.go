package contact

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// postRootHandler handles POST /api/contact (auth: public, origin check).
// Port of api/src/contact.ts:19.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

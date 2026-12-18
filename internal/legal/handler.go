package legal

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getOperatorHandler handles GET /api/legal/operator (auth: public).
// Port of api/src/legal.ts:63.
func getOperatorHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getTermsHandler handles GET /api/legal/terms (auth: public).
// Port of api/src/legal.ts:76.
func getTermsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

package root

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET / (auth: public). Redirects to https://docs.ysocial.cc/.
// Port of api/src/app.ts:145.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getAPIStatusHandler handles GET /api/status (auth: public).
// Port of api/src/health.ts:190.
func getAPIStatusHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

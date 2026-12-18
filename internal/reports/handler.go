package reports

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getReasonsHandler handles GET /api/reports/reasons (auth: public).
// Port of api/src/reports.ts:149.
func getReasonsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRootHandler handles POST /api/reports (auth: user).
// Port of api/src/reports.ts:153.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPublicHandler handles POST /api/reports/public (auth: public).
// Port of api/src/reports.ts:220.
func postPublicHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getStatusTokenHandler handles GET /api/reports/status/{token} (auth: public).
// Port of api/src/reports.ts:250.
func getStatusTokenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

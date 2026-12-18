package reports

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/reports (auth: staff).
// Port of api/src/admin-reports.ts:75.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSummaryHandler handles GET /api/admin/reports/summary (auth: staff).
// Port of api/src/admin-reports.ts:100.
func getSummaryHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDHandler handles GET /api/admin/reports/{id} (auth: staff).
// Port of api/src/admin-reports.ts:134.
func getIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDResolveHandler handles POST /api/admin/reports/{id}/resolve (auth: staff (write)).
// Port of api/src/admin-reports.ts:178.
func postIDResolveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDEscalateHandler handles POST /api/admin/reports/{id}/escalate (auth: staff (write)).
// Port of api/src/admin-reports.ts:297.
func postIDEscalateHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDReopenHandler handles POST /api/admin/reports/{id}/reopen (auth: staff (write)).
// Port of api/src/admin-reports.ts:320.
func postIDReopenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

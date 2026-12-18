package safety

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getIncidentsHandler handles GET /api/admin/safety/incidents (auth: staff).
// Port of api/src/safety/admin-safety.ts:18.
func getIncidentsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchIncidentsIDHandler handles PATCH /api/admin/safety/incidents/{id} (auth: admin (write)).
// Port of api/src/safety/admin-safety.ts:51.
func patchIncidentsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postFlagsIDSuspectedCsamHandler handles POST /api/admin/safety/flags/{id}/suspected-csam (auth: admin (write)).
// Port of api/src/safety/admin-safety.ts:74.
func postFlagsIDSuspectedCsamHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

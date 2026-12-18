package activity

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/activity (auth: staff).
// Port of api/src/admin-activity.ts:45.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getFacetsHandler handles GET /api/admin/activity/facets (auth: staff).
// Port of api/src/admin-activity.ts:58.
func getFacetsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getExportHandler handles GET /api/admin/activity/export (auth: staff).
// Port of api/src/admin-activity.ts:116.
func getExportHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

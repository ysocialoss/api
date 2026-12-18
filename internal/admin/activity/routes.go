package activity

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/activity.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /facets", getFacetsHandler)
	mux.HandleFunc("GET /export", getExportHandler)

	return mux
}

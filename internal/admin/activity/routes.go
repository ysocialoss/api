package activity

import "net/http"

// Routes is mounted at /api/admin/activity.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /facets", getFacetsHandler)
	mux.HandleFunc("GET /export", getExportHandler)

	return mux
}

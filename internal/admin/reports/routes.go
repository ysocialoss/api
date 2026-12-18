package reports

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/reports.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /summary", getSummaryHandler)
	mux.HandleFunc("GET /{id}", getIDHandler)
	mux.HandleFunc("POST /{id}/resolve", postIDResolveHandler)
	mux.HandleFunc("POST /{id}/escalate", postIDEscalateHandler)
	mux.HandleFunc("POST /{id}/reopen", postIDReopenHandler)

	return mux
}

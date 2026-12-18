package safety

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/safety.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /incidents", getIncidentsHandler)
	mux.HandleFunc("PATCH /incidents/{id}", patchIncidentsIDHandler)
	mux.HandleFunc("POST /flags/{id}/suspected-csam", postFlagsIDSuspectedCsamHandler)

	return mux
}

package safety

import "net/http"

// Routes is mounted at /api/admin/safety.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /incidents", getIncidentsHandler)
	mux.HandleFunc("PATCH /incidents/{id}", patchIncidentsIDHandler)
	mux.HandleFunc("POST /flags/{id}/suspected-csam", postFlagsIDSuspectedCsamHandler)

	return mux
}

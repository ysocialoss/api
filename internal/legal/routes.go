package legal

import "net/http"

// Routes is mounted at /api/legal.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /operator", getOperatorHandler)
	mux.HandleFunc("GET /terms", getTermsHandler)

	return mux
}

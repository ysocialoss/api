package legal

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/legal.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /operator", getOperatorHandler)
	mux.HandleFunc("GET /terms", getTermsHandler)

	return mux
}

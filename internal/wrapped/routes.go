package wrapped

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/wrapped.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{year}", getYearHandler)

	return mux
}

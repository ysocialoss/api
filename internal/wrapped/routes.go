package wrapped

import "net/http"

// Routes is mounted at /api/wrapped.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{year}", getYearHandler)

	return mux
}

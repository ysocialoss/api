package root

import "net/http"

// Routes is mounted at the server root. It only claims the paths below.
func Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /api/status", getAPIStatusHandler)
}

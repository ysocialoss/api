package health

import "net/http"

// Routes registers the health checks at the server root, where the probes expect them.
func Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /live", liveHandler)
	mux.HandleFunc("GET /ready", readyHandler)
	mux.HandleFunc("GET /health", healthHandler) // admin only
}

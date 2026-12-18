package github

import "net/http"

// Routes is mounted at /api/github.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /connect", postConnectHandler)
	mux.HandleFunc("GET /callback", getCallbackHandler)
	mux.HandleFunc("PATCH /{$}", patchRootHandler)
	mux.HandleFunc("DELETE /{$}", deleteRootHandler)
	mux.HandleFunc("POST /refresh", postRefreshHandler)

	return mux
}

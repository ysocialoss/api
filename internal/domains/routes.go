package domains

import "net/http"

// Routes is mounted at /api/domains.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /icon/{domain}", getIconDomainHandler)
	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("POST /{id}/verify", postIDVerifyHandler)
	mux.HandleFunc("PATCH /{id}", patchIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)
	mux.HandleFunc("POST /{id}/domain-connect", postIDDomainConnectHandler)

	return mux
}

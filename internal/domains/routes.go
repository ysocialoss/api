package domains

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/domains.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /icon/{domain}", getIconDomainHandler)
	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("POST /{id}/verify", postIDVerifyHandler)
	mux.HandleFunc("PATCH /{id}", patchIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)
	mux.HandleFunc("POST /{id}/domain-connect", postIDDomainConnectHandler)

	return mux
}

package domains

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getIconDomainHandler handles GET /api/domains/icon/{domain} (auth: public).
// Port of api/src/domains.ts:74.
func getIconDomainHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getRootHandler handles GET /api/domains (auth: approved user).
// Port of api/src/domains.ts:95.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRootHandler handles POST /api/domains (auth: user).
// Port of api/src/domains.ts:102.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDVerifyHandler handles POST /api/domains/{id}/verify (auth: user).
// Port of api/src/domains.ts:162.
func postIDVerifyHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchIDHandler handles PATCH /api/domains/{id} (auth: user).
// Port of api/src/domains.ts:183.
func patchIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/domains/{id} (auth: user).
// Port of api/src/domains.ts:196.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDDomainConnectHandler handles POST /api/domains/{id}/domain-connect (auth: user).
// Port of api/src/domains.ts:227.
func postIDDomainConnectHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

package connections

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getTwitchLiveHandler handles GET /api/connections/twitch/live (auth: public).
// Port of api/src/connections.ts:48.
func getTwitchLiveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getRootHandler handles GET /api/connections (auth: approved user).
// Port of api/src/connections.ts:56.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postProviderConnectHandler handles POST /api/connections/{provider}/connect (auth: user).
// Port of api/src/connections.ts:68.
func postProviderConnectHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postProviderLinkHandler handles POST /api/connections/{provider}/link (auth: user).
// Port of api/src/connections.ts:96.
func postProviderLinkHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getProviderCallbackHandler handles GET /api/connections/{provider}/callback (auth: approved user).
// Port of api/src/connections.ts:120.
func getProviderCallbackHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchProviderHandler handles PATCH /api/connections/{provider} (auth: user).
// Port of api/src/connections.ts:187.
func patchProviderHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteProviderHandler handles DELETE /api/connections/{provider} (auth: user).
// Port of api/src/connections.ts:199.
func deleteProviderHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

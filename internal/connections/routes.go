package connections

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/connections.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /twitch/live", getTwitchLiveHandler)
	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{provider}/connect", postProviderConnectHandler)
	mux.HandleFunc("POST /{provider}/link", postProviderLinkHandler)
	mux.HandleFunc("GET /{provider}/callback", getProviderCallbackHandler)
	mux.HandleFunc("PATCH /{provider}", patchProviderHandler)
	mux.HandleFunc("DELETE /{provider}", deleteProviderHandler)

	return mux
}

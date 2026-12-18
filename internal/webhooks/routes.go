package webhooks

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /webhooks.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("POST /cns", postCnsHandler)
	mux.HandleFunc("POST /livekit", postLivekitHandler)

	return mux
}

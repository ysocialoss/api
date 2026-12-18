package webhooks

import "net/http"

// Routes is mounted at /webhooks.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("POST /cns", postCnsHandler)
	mux.HandleFunc("POST /livekit", postLivekitHandler)

	return mux
}

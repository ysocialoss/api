package voicechats

import "net/http"

// Routes is mounted at /api/admin/voice-chats.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{postId}/end", postPostIDEndHandler)

	return mux
}

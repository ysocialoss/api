package voicechats

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/voice-chats.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /{postId}", getPostIDHandler)
	mux.HandleFunc("POST /{postId}/token", postPostIDTokenHandler)
	mux.HandleFunc("POST /{postId}/end", postPostIDEndHandler)
	mux.HandleFunc("POST /{postId}/remove/{userId}", postPostIDRemoveUserIDHandler)
	mux.HandleFunc("POST /{postId}/deafen", postPostIDDeafenHandler)
	mux.HandleFunc("POST /{postId}/mute/{userId}", postPostIDMuteUserIDHandler)
	mux.HandleFunc("POST /{postId}/kick-vote/{userId}", postPostIDKickVoteUserIDHandler)

	return mux
}

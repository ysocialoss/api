package voicechats

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/voice-chats (auth: public).
// Port of api/src/voice-chats.ts:193.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPostIDHandler handles GET /api/voice-chats/{postId} (auth: optional viewer).
// Port of api/src/voice-chats.ts:201.
func getPostIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostIDTokenHandler handles POST /api/voice-chats/{postId}/token (auth: user).
// Port of api/src/voice-chats.ts:220.
func postPostIDTokenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostIDEndHandler handles POST /api/voice-chats/{postId}/end (auth: user).
// Port of api/src/voice-chats.ts:256.
func postPostIDEndHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostIDRemoveUserIDHandler handles POST /api/voice-chats/{postId}/remove/{userId} (auth: user).
// Port of api/src/voice-chats.ts:264.
func postPostIDRemoveUserIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostIDDeafenHandler handles POST /api/voice-chats/{postId}/deafen (auth: user).
// Port of api/src/voice-chats.ts:287.
func postPostIDDeafenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostIDMuteUserIDHandler handles POST /api/voice-chats/{postId}/mute/{userId} (auth: user).
// Port of api/src/voice-chats.ts:301.
func postPostIDMuteUserIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostIDKickVoteUserIDHandler handles POST /api/voice-chats/{postId}/kick-vote/{userId} (auth: user).
// Port of api/src/voice-chats.ts:331.
func postPostIDKickVoteUserIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

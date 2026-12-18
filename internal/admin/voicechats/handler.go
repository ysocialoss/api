package voicechats

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/voice-chats (auth: staff).
// Port of api/src/admin-voice-chats.ts:45.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostIDEndHandler handles POST /api/admin/voice-chats/{postId}/end (auth: staff (write)).
// Port of api/src/admin-voice-chats.ts:63.
func postPostIDEndHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

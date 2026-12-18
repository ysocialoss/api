package webhooks

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// postCnsHandler handles POST /webhooks/cns (auth: public).
// Port of api/src/auth/webhook.ts:32.
func postCnsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postLivekitHandler handles POST /webhooks/livekit (auth: public).
// Port of api/src/voice-chats.ts:385.
func postLivekitHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

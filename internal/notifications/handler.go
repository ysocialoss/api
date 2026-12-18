package notifications

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getPreferencesHandler handles GET /api/notifications/preferences (auth: approved user).
// Port of api/src/notifications.ts:32.
func getPreferencesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchPreferencesHandler handles PATCH /api/notifications/preferences (auth: user).
// Port of api/src/notifications.ts:39.
func patchPreferencesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getRootHandler handles GET /api/notifications (auth: user).
// Port of api/src/notifications.ts:59.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putReadHandler handles PUT /api/notifications/read (auth: user).
// Port of api/src/notifications.ts:167.
func putReadHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putIDReadHandler handles PUT /api/notifications/{id}/read (auth: user).
// Port of api/src/notifications.ts:186.
func putIDReadHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchPreviewsHandler handles PATCH /api/notifications/previews (auth: user).
// Port of api/src/notifications.ts:203.
func patchPreviewsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPushHandler handles GET /api/notifications/push (auth: user).
// Port of api/src/notifications.ts:213.
func getPushHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putPushPromptDismissalHandler handles PUT /api/notifications/push/prompt-dismissal (auth: user).
// Port of api/src/notifications.ts:247.
func putPushPromptDismissalHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putPushHandler handles PUT /api/notifications/push (auth: user).
// Port of api/src/notifications.ts:255.
func putPushHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchPushMuteHandler handles PATCH /api/notifications/push/mute (auth: user).
// Port of api/src/notifications.ts:280.
func patchPushMuteHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deletePushHandler handles DELETE /api/notifications/push (auth: user).
// Port of api/src/notifications.ts:320.
func deletePushHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

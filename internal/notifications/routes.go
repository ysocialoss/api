package notifications

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/notifications.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /preferences", getPreferencesHandler)
	mux.HandleFunc("PATCH /preferences", patchPreferencesHandler)
	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("PUT /read", putReadHandler)
	mux.HandleFunc("PUT /{id}/read", putIDReadHandler)
	mux.HandleFunc("PATCH /previews", patchPreviewsHandler)
	mux.HandleFunc("GET /push", getPushHandler)
	mux.HandleFunc("PUT /push/prompt-dismissal", putPushPromptDismissalHandler)
	mux.HandleFunc("PUT /push", putPushHandler)
	mux.HandleFunc("PATCH /push/mute", patchPushMuteHandler)
	mux.HandleFunc("DELETE /push", deletePushHandler)

	return mux
}

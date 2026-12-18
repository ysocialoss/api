package dms

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/dms.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /preferences", getPreferencesHandler)
	mux.HandleFunc("PUT /preferences/read-receipts", putPreferencesReadReceiptsHandler)
	mux.HandleFunc("PUT /preferences", putPreferencesHandler)
	mux.HandleFunc("GET /devices", getDevicesHandler)
	mux.HandleFunc("POST /devices", postDevicesHandler)
	mux.HandleFunc("PATCH /devices/{id}", patchDevicesIDHandler)
	mux.HandleFunc("POST /devices/reset", postDevicesResetHandler)
	mux.HandleFunc("GET /devices/{targetId}/backfill", getDevicesTargetIDBackfillHandler)
	mux.HandleFunc("POST /devices/{targetId}/envelopes", postDevicesTargetIDEnvelopesHandler)
	mux.HandleFunc("POST /devices/{id}/{action}", postDevicesIDActionHandler)
	mux.HandleFunc("GET /conversations", getConversationsHandler)
	mux.HandleFunc("GET /unread", getUnreadHandler)
	mux.HandleFunc("POST /conversations", postConversationsHandler)
	mux.HandleFunc("GET /conversations/{id}", getConversationsIDHandler)
	mux.HandleFunc("POST /conversations/{id}/invite", postConversationsIDInviteHandler)
	mux.HandleFunc("POST /conversations/{id}/unblock", postConversationsIDUnblockHandler)
	mux.HandleFunc("POST /conversations/{id}/close", postConversationsIDCloseHandler)
	mux.HandleFunc("PUT /conversations/{id}", putConversationsIDHandler)
	mux.HandleFunc("POST /conversations/{id}/members", postConversationsIDMembersHandler)
	mux.HandleFunc("DELETE /conversations/{id}/members/{userId}", deleteConversationsIDMembersUserIDHandler)
	mux.HandleFunc("PUT /conversations/{id}/members/{userId}/role", putConversationsIDMembersUserIDRoleHandler)
	mux.HandleFunc("POST /conversations/{id}/leave", postConversationsIDLeaveHandler)
	mux.HandleFunc("GET /notification-previews/{id}", getNotificationPreviewsIDHandler)
	mux.HandleFunc("GET /conversations/{id}/messages", getConversationsIDMessagesHandler)
	mux.HandleFunc("GET /conversations/{id}/messages/{messageId}", getConversationsIDMessagesMessageIDHandler)
	mux.HandleFunc("PUT /read", putReadHandler)
	mux.HandleFunc("PUT /conversations/{id}/read", putConversationsIDReadHandler)
	mux.HandleFunc("POST /conversations/{id}/messages", postConversationsIDMessagesHandler)
	mux.HandleFunc("PUT /conversations/{id}/messages/{messageId}", putConversationsIDMessagesMessageIDHandler)
	mux.HandleFunc("DELETE /conversations/{id}/messages/{messageId}", deleteConversationsIDMessagesMessageIDHandler)
	mux.HandleFunc("PUT /conversations/{id}/messages/{messageId}/reaction", putConversationsIDMessagesMessageIDReactionHandler)
	mux.HandleFunc("PUT /conversations/{id}/messages/{messageId}/vote", putConversationsIDMessagesMessageIDVoteHandler)
	mux.HandleFunc("GET /link-preview", getLinkPreviewHandler)
	mux.HandleFunc("GET /link-preview-image", getLinkPreviewImageHandler)
	mux.HandleFunc("GET /link-preview-icon", getLinkPreviewIconHandler)
	mux.HandleFunc("POST /conversations/{id}/attachments", postConversationsIDAttachmentsHandler)
	mux.HandleFunc("GET /conversations/{id}/attachments/{attachmentId}", getConversationsIDAttachmentsAttachmentIDHandler)
	mux.HandleFunc("GET /live", getLiveHandler)

	return mux
}

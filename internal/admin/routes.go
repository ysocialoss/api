package admin

import (
	"net/http"

	"ysocial.cc/api/internal/admin/activity"
	"ysocial.cc/api/internal/admin/appeals"
	"ysocial.cc/api/internal/admin/changelog"
	"ysocial.cc/api/internal/admin/contact"
	"ysocial.cc/api/internal/admin/features"
	"ysocial.cc/api/internal/admin/payments"
	"ysocial.cc/api/internal/admin/queues"
	"ysocial.cc/api/internal/admin/reports"
	"ysocial.cc/api/internal/admin/safety"
	"ysocial.cc/api/internal/admin/system"
	"ysocial.cc/api/internal/admin/voicechats"
	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin.
func Routes() http.Handler {
	mux := http.NewServeMux()

	httpx.Mount(mux, "/activity", activity.Routes())
	httpx.Mount(mux, "/appeals", appeals.Routes())
	httpx.Mount(mux, "/changelog", changelog.Routes())
	httpx.Mount(mux, "/contact", contact.Routes())
	httpx.Mount(mux, "/features", features.Routes())
	httpx.Mount(mux, "/payments", payments.Routes())
	httpx.Mount(mux, "/queues", queues.Routes())
	httpx.Mount(mux, "/reports", reports.Routes())
	httpx.Mount(mux, "/safety", safety.Routes())
	httpx.Mount(mux, "/system", system.Routes())
	httpx.Mount(mux, "/voice-chats", voicechats.Routes())

	mux.HandleFunc("GET /session", getSessionHandler)
	mux.HandleFunc("GET /post-images/{id}", getPostImagesIDHandler)
	mux.HandleFunc("GET /overview", getOverviewHandler)
	mux.HandleFunc("GET /user/{id}", getUserIDHandler)
	mux.HandleFunc("GET /post/{id}", getPostIDHandler)
	mux.HandleFunc("GET /flags", getFlagsHandler)
	mux.HandleFunc("GET /flags/{id}/image", getFlagsIDImageHandler)
	mux.HandleFunc("DELETE /flags/{id}", deleteFlagsIDHandler)
	mux.HandleFunc("GET /waitlist", getWaitlistHandler)
	mux.HandleFunc("GET /waitlist/live", getWaitlistLiveHandler)
	mux.HandleFunc("GET /posts", getPostsHandler)
	mux.HandleFunc("GET /users", getUsersHandler)
	mux.HandleFunc("PATCH /users/{id}/account", patchUsersIDAccountHandler)
	mux.HandleFunc("PATCH /users/{id}/invites", patchUsersIDInvitesHandler)
	mux.HandleFunc("POST /waitlist/{id}/approve", postWaitlistIDApproveHandler)
	mux.HandleFunc("PATCH /posts/{id}", patchPostsIDHandler)
	mux.HandleFunc("PATCH /posts/{id}/visibility", patchPostsIDVisibilityHandler)
	mux.HandleFunc("DELETE /posts/{id}", deletePostsIDHandler)
	mux.HandleFunc("POST /posts/{id}/attachments/images", postPostsIDAttachmentsImagesHandler)
	mux.HandleFunc("POST /posts/{id}/attachments/images/{imageId}", postPostsIDAttachmentsImagesHandler)
	mux.HandleFunc("DELETE /posts/{id}/attachments/{kind}", deletePostsIDAttachmentsKindHandler)
	mux.HandleFunc("DELETE /posts/{id}/attachments/{kind}/{imageId}", deletePostsIDAttachmentsKindHandler)
	mux.HandleFunc("PATCH /users/{id}/profile", patchUsersIDProfileHandler)
	mux.HandleFunc("PUT /users/{id}/profile/{kind}", putUsersIDProfileKindHandler)
	mux.HandleFunc("PATCH /users/profiles", patchUsersProfilesHandler)
	mux.HandleFunc("PATCH /users/roles", patchUsersRolesHandler)
	mux.HandleFunc("GET /badge-options", getBadgeOptionsHandler)
	mux.HandleFunc("PATCH /users/badges", patchUsersBadgesHandler)
	mux.HandleFunc("PATCH /users/{id}/badges", patchUsersIDBadgesHandler)

	return mux
}

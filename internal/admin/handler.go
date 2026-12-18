package admin

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getSessionHandler handles GET /api/admin/session (auth: staff).
// Port of api/src/admin.ts:53.
func getSessionHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPostImagesIDHandler handles GET /api/admin/post-images/{id} (auth: staff).
// Port of api/src/admin.ts:58.
func getPostImagesIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getOverviewHandler handles GET /api/admin/overview (auth: admin (write)).
// Port of api/src/admin.ts:125.
func getOverviewHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getUserIDHandler handles GET /api/admin/user/{id} (auth: admin (write)).
// Port of api/src/admin.ts:159.
func getUserIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPostIDHandler handles GET /api/admin/post/{id} (auth: admin (write)).
// Port of api/src/admin.ts:192.
func getPostIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getFlagsHandler handles GET /api/admin/flags (auth: staff).
// Port of api/src/admin.ts:213.
func getFlagsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getFlagsIDImageHandler handles GET /api/admin/flags/{id}/image (auth: staff).
// Port of api/src/admin.ts:231.
func getFlagsIDImageHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteFlagsIDHandler handles DELETE /api/admin/flags/{id} (auth: admin (write)).
// Port of api/src/admin.ts:241.
func deleteFlagsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getWaitlistHandler handles GET /api/admin/waitlist (auth: admin (write)).
// Port of api/src/admin.ts:263.
func getWaitlistHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getWaitlistLiveHandler handles GET /api/admin/waitlist/live (auth: staff). SSE stream.
// Port of api/src/admin.ts:274.
func getWaitlistLiveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPostsHandler handles GET /api/admin/posts (auth: staff).
// Port of api/src/admin.ts:294.
func getPostsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getUsersHandler handles GET /api/admin/users (auth: admin (write)).
// Port of api/src/admin.ts:315.
func getUsersHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchUsersIDAccountHandler handles PATCH /api/admin/users/{id}/account (auth: admin (write)).
// Port of api/src/admin.ts:350.
func patchUsersIDAccountHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchUsersIDInvitesHandler handles PATCH /api/admin/users/{id}/invites (auth: admin (write)).
// Port of api/src/admin.ts:406.
func patchUsersIDInvitesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postWaitlistIDApproveHandler handles POST /api/admin/waitlist/{id}/approve (auth: admin (write)).
// Port of api/src/admin.ts:431.
func postWaitlistIDApproveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchPostsIDHandler handles PATCH /api/admin/posts/{id} (auth: admin (write)).
// Port of api/src/admin.ts:456.
func patchPostsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchPostsIDVisibilityHandler handles PATCH /api/admin/posts/{id}/visibility (auth: staff (write)).
// Port of api/src/admin.ts:485.
func patchPostsIDVisibilityHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deletePostsIDHandler handles DELETE /api/admin/posts/{id} (auth: admin (write)).
// Port of api/src/admin.ts:518.
func deletePostsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postPostsIDAttachmentsImagesHandler handles POST /api/admin/posts/{id}/attachments/images/{imageId} (auth: admin (write)).
// Port of api/src/admin.ts:551.
func postPostsIDAttachmentsImagesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deletePostsIDAttachmentsKindHandler handles DELETE /api/admin/posts/{id}/attachments/{kind}/{imageId} (auth: admin (write)).
// Port of api/src/admin.ts:595.
func deletePostsIDAttachmentsKindHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchUsersIDProfileHandler handles PATCH /api/admin/users/{id}/profile (auth: admin (write)).
// Port of api/src/admin.ts:679.
func patchUsersIDProfileHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putUsersIDProfileKindHandler handles PUT /api/admin/users/{id}/profile/{kind} (auth: admin (write)).
// Port of api/src/admin.ts:736.
func putUsersIDProfileKindHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchUsersProfilesHandler handles PATCH /api/admin/users/profiles (auth: admin (write)).
// Port of api/src/admin.ts:755.
func patchUsersProfilesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchUsersRolesHandler handles PATCH /api/admin/users/roles (auth: admin (write)).
// Port of api/src/admin.ts:790.
func patchUsersRolesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getBadgeOptionsHandler handles GET /api/admin/badge-options (auth: staff).
// Port of api/src/admin.ts:816.
func getBadgeOptionsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchUsersBadgesHandler handles PATCH /api/admin/users/badges (auth: admin (write)).
// Port of api/src/admin.ts:837.
func patchUsersBadgesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchUsersIDBadgesHandler handles PATCH /api/admin/users/{id}/badges (auth: admin (write)).
// Port of api/src/admin.ts:879.
func patchUsersIDBadgesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

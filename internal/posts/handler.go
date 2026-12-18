package posts

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/posts (auth: optional viewer).
// Port of api/src/posts.ts:475.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPollResultsHandler handles GET /api/posts/poll-results (auth: optional viewer).
// Port of api/src/posts.ts:476.
func getPollResultsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getStatesHandler handles GET /api/posts/states (auth: optional viewer).
// Port of api/src/posts.ts:490.
func getStatesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRootHandler handles POST /api/posts (auth: user).
// Port of api/src/posts.ts:508.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSavedHandler handles GET /api/posts/saved (auth: approved user).
// Port of api/src/posts.ts:523.
func getSavedHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDHandler handles GET /api/posts/{id} (auth: optional viewer).
// Port of api/src/posts.ts:573.
func getIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDTranslateHandler handles POST /api/posts/{id}/translate (auth: approved user).
// Port of api/src/posts.ts:587.
func postIDTranslateHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDLinkPreviewsHandler handles GET /api/posts/{id}/link-previews (auth: optional viewer).
// Port of api/src/posts.ts:596.
func getIDLinkPreviewsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDLinkPreviewImageKeyHandler handles GET /api/posts/{id}/link-preview-image/{key} (auth: optional viewer).
// Port of api/src/posts.ts:608.
func getIDLinkPreviewImageKeyHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDLinkPreviewIconKeyHandler handles GET /api/posts/{id}/link-preview-icon/{key} (auth: optional viewer).
// Port of api/src/posts.ts:621.
func getIDLinkPreviewIconKeyHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDThreadHandler handles GET /api/posts/{id}/thread (auth: optional viewer).
// Port of api/src/posts.ts:642.
func getIDThreadHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDEditsHandler handles GET /api/posts/{id}/edits (auth: public).
// Port of api/src/posts.ts:702.
func getIDEditsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDRepliesHandler handles GET /api/posts/{id}/replies (auth: optional viewer).
// Port of api/src/posts.ts:716.
func getIDRepliesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putIDPollVoteHandler handles PUT /api/posts/{id}/poll/vote (auth: user).
// Port of api/src/posts.ts:718.
func putIDPollVoteHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDPollVotersHandler handles GET /api/posts/{id}/poll/voters (auth: public).
// Port of api/src/posts.ts:755.
func getIDPollVotersHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getIDActivityHandler handles GET /api/posts/{id}/activity (auth: optional viewer).
// Port of api/src/posts.ts:795.
func getIDActivityHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postIDRepliesHandler handles POST /api/posts/{id}/replies (auth: user).
// Port of api/src/posts.ts:846.
func postIDRepliesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putIDLikeHandler handles PUT /api/posts/{id}/like (auth: user).
// Port of api/src/posts.ts:910.
func putIDLikeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDLikeHandler handles DELETE /api/posts/{id}/like (auth: user).
// Port of api/src/posts.ts:913.
func deleteIDLikeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putIDRepostHandler handles PUT /api/posts/{id}/repost (auth: user).
// Port of api/src/posts.ts:1004.
func putIDRepostHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDRepostHandler handles DELETE /api/posts/{id}/repost (auth: user).
// Port of api/src/posts.ts:1007.
func deleteIDRepostHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putIDSaveHandler handles PUT /api/posts/{id}/save (auth: user).
// Port of api/src/posts.ts:1039.
func putIDSaveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDSaveHandler handles DELETE /api/posts/{id}/save (auth: user).
// Port of api/src/posts.ts:1042.
func deleteIDSaveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putIDPinHandler handles PUT /api/posts/{id}/pin (auth: user).
// Port of api/src/posts.ts:1078.
func putIDPinHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDPinHandler handles DELETE /api/posts/{id}/pin (auth: user).
// Port of api/src/posts.ts:1081.
func deleteIDPinHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchIDHandler handles PATCH /api/posts/{id} (auth: user).
// Port of api/src/posts.ts:1084.
func patchIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/posts/{id} (auth: user).
// Port of api/src/posts.ts:1096.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

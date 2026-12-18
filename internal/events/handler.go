package events

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/events (auth: public).
// Port of api/src/events.ts:120.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSlugHandler handles GET /api/events/{slug} (auth: optional viewer).
// Port of api/src/events.ts:153.
func getSlugHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSlugSubmissionsHandler handles GET /api/events/{slug}/submissions (auth: optional viewer).
// Port of api/src/events.ts:205.
func getSlugSubmissionsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSlugResultsHandler handles GET /api/events/{slug}/results (auth: optional viewer).
// Port of api/src/events.ts:221.
func getSlugResultsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSlugAssetsIDHandler handles GET /api/events/{slug}/assets/{id} (auth: public).
// Port of api/src/events.ts:235.
func getSlugAssetsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSlugImagesIDHandler handles GET /api/events/{slug}/images/{id} (auth: optional viewer).
// Port of api/src/events.ts:245.
func getSlugImagesIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postSlugSubmissionImagesHandler handles POST /api/events/{slug}/submission-images (auth: user).
// Port of api/src/events.ts:264.
func postSlugSubmissionImagesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteSlugSubmissionImagesIDHandler handles DELETE /api/events/{slug}/submission-images/{id} (auth: user).
// Port of api/src/events.ts:298.
func deleteSlugSubmissionImagesIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postSlugMySubmissionsHandler handles POST /api/events/{slug}/my-submissions (auth: user).
// Port of api/src/events.ts:382.
func postSlugMySubmissionsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putSlugMySubmissionsIDHandler handles PUT /api/events/{slug}/my-submissions/{id} (auth: user).
// Port of api/src/events.ts:386.
func putSlugMySubmissionsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteSlugMySubmissionsIDHandler handles DELETE /api/events/{slug}/my-submissions/{id} (auth: user).
// Port of api/src/events.ts:392.
func deleteSlugMySubmissionsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putSlugVotesSubmissionIDHandler handles PUT /api/events/{slug}/votes/{submissionId} (auth: user).
// Port of api/src/events.ts:415.
func putSlugVotesSubmissionIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteSlugVotesSubmissionIDHandler handles DELETE /api/events/{slug}/votes/{submissionId} (auth: user).
// Port of api/src/events.ts:445.
func deleteSlugVotesSubmissionIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

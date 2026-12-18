package profiles

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getPronounsRecommendationsHandler handles GET /api/profiles/pronouns/recommendations (auth: public).
// Port of api/src/profiles.ts:39.
func getPronounsRecommendationsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getBadgeIconsIconHandler handles GET /api/profiles/badge-icons/{icon} (auth: public).
// Port of api/src/profiles.ts:46.
func getBadgeIconsIconHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getSuggestionsHandler handles GET /api/profiles/suggestions (auth: user).
// Port of api/src/profiles.ts:55.
func getSuggestionsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchMeHandler handles PATCH /api/profiles/me (auth: profile owner).
// Port of api/src/profiles.ts:72.
func patchMeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteMeHandler handles DELETE /api/profiles/me (auth: session, origin check).
// Port of api/src/profiles.ts:99.
func deleteMeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getHandleAvailabilityHandler handles GET /api/profiles/{handle}/availability (auth: optional viewer).
// Port of api/src/profiles.ts:130.
func getHandleAvailabilityHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getHandleCardHandler handles GET /api/profiles/{handle}/card (auth: optional viewer).
// Port of api/src/profiles.ts:141.
func getHandleCardHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getHandleListHandler handles GET /api/profiles/{handle}/{list} (auth: optional viewer).
// Port of api/src/profiles.ts:200.
func getHandleListHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getHandleTimelineHandler handles GET /api/profiles/{handle}/timeline (auth: optional viewer).
// Port of api/src/profiles.ts:320.
func getHandleTimelineHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getHandleHandler handles GET /api/profiles/{handle} (auth: user).
// Port of api/src/profiles.ts:349.
func getHandleHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putHandleFollowHandler handles PUT /api/profiles/{handle}/follow (auth: user).
// Port of api/src/profiles.ts:518.
func putHandleFollowHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteHandleFollowHandler handles DELETE /api/profiles/{handle}/follow (auth: user).
// Port of api/src/profiles.ts:521.
func deleteHandleFollowHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

package profiles

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/profiles.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /pronouns/recommendations", getPronounsRecommendationsHandler)
	mux.HandleFunc("GET /badge-icons/{icon}", getBadgeIconsIconHandler)
	mux.HandleFunc("GET /suggestions", getSuggestionsHandler)
	mux.HandleFunc("PATCH /me", patchMeHandler)
	mux.HandleFunc("DELETE /me", deleteMeHandler)
	mux.HandleFunc("GET /{handle}/{list}", handleSubrouteHandler)
	mux.HandleFunc("GET /{handle}", getHandleHandler)
	mux.HandleFunc("PUT /{handle}/follow", putHandleFollowHandler)
	mux.HandleFunc("DELETE /{handle}/follow", deleteHandleFollowHandler)

	return mux
}

// handleSubrouteHandler serves GET /{handle}/<name>. Go's mux can't hold these as separate
// patterns next to /badge-icons/{icon}, so this switch picks the handler instead.
// /badge-icons/{icon} still wins, as it did in Express.
func handleSubrouteHandler(w http.ResponseWriter, r *http.Request) {
	switch r.PathValue("list") {
	case "availability":
		getHandleAvailabilityHandler(w, r)
	case "card":
		getHandleCardHandler(w, r)
	case "followers", "following":
		getHandleListHandler(w, r)
	case "timeline":
		getHandleTimelineHandler(w, r)
	default:
		httpx.Error(w, http.StatusNotFound, "route_not_found")
	}
}

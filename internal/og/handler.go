package og

import (
	"net/http"
	"strings"

	"ysocial.cc/api/internal/httpx"
)

// getPostsIDPNGHandler handles GET /api/og/posts/{id}.png (auth: public). PNG.
// Port of api/src/og.ts:81.
func getPostsIDPNGHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getPostsIDHandler handles GET /api/og/posts/{id} (auth: public).
// Port of api/src/og.ts:98.
func getPostsIDHandler(w http.ResponseWriter, r *http.Request) {
	if strings.HasSuffix(r.PathValue("id"), ".png") {
		getPostsIDPNGHandler(w, r)
		return
	}
	httpx.NotImplemented(w, r)
}

// getProfilesHandlePNGHandler handles GET /api/og/profiles/{handle}.png (auth: public). PNG.
// Port of api/src/og.ts:106.
func getProfilesHandlePNGHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getProfilesHandleHandler handles GET /api/og/profiles/{handle} (auth: public).
// Port of api/src/og.ts:123.
func getProfilesHandleHandler(w http.ResponseWriter, r *http.Request) {
	if strings.HasSuffix(r.PathValue("handle"), ".png") {
		getProfilesHandlePNGHandler(w, r)
		return
	}
	httpx.NotImplemented(w, r)
}

// getEventsSlugPNGHandler handles GET /api/og/events/{slug}.png (auth: public). PNG.
// Port of api/src/og.ts:142.
func getEventsSlugPNGHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getEventsSlugHandler handles GET /api/og/events/{slug} (auth: public).
// Port of api/src/og.ts:159.
func getEventsSlugHandler(w http.ResponseWriter, r *http.Request) {
	if strings.HasSuffix(r.PathValue("slug"), ".png") {
		getEventsSlugPNGHandler(w, r)
		return
	}
	httpx.NotImplemented(w, r)
}

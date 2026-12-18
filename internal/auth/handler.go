package auth

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getLoginHandler handles GET /auth/login (auth: public).
// Port of api/src/auth.ts:47.
func getLoginHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getAdminLoginHandler handles GET /auth/admin/login (auth: public).
// Port of api/src/auth.ts:47.
func getAdminLoginHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getCallbackHandler handles GET /auth/callback (auth: public).
// Port of api/src/auth.ts:100.
func getCallbackHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postAppTokenHandler handles POST /auth/app/token (auth: profile owner, origin check).
// Port of api/src/auth.ts:209.
func postAppTokenHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getMeHandler handles GET /auth/me (auth: session (optional)).
// Port of api/src/auth.ts:234.
func getMeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putNavigationHandler handles PUT /auth/navigation (auth: profile owner).
// Port of api/src/auth.ts:276.
func putNavigationHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putNamePaintsHandler handles PUT /auth/name-paints (auth: session, origin check).
// Port of api/src/auth.ts:292.
func putNamePaintsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putNamePaintAnimationsHandler handles PUT /auth/name-paint-animations (auth: session, origin check).
// Port of api/src/auth.ts:292.
func putNamePaintAnimationsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getApprovalLiveHandler handles GET /auth/approval/live (auth: session). SSE stream.
// Port of api/src/auth.ts:305.
func getApprovalLiveHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postProfileHandler handles POST /auth/profile (auth: session (optional), origin check).
// Port of api/src/auth.ts:309.
func postProfileHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postTermsHandler handles POST /auth/terms (auth: session, origin check).
// Port of api/src/auth.ts:387.
func postTermsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postLogoutHandler handles POST /auth/logout (auth: public, origin check).
// Port of api/src/auth.ts:406.
func postLogoutHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postAdminLogoutHandler handles POST /auth/admin/logout (auth: public, origin check).
// Port of api/src/auth.ts:406.
func postAdminLogoutHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

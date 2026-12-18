package auth

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /auth.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /login", getLoginHandler)
	mux.HandleFunc("GET /admin/login", getAdminLoginHandler)
	mux.HandleFunc("GET /callback", getCallbackHandler)
	mux.HandleFunc("POST /app/token", postAppTokenHandler)
	mux.HandleFunc("GET /me", getMeHandler)
	mux.HandleFunc("PUT /navigation", putNavigationHandler)
	mux.HandleFunc("PUT /name-paints", putNamePaintsHandler)
	mux.HandleFunc("PUT /name-paint-animations", putNamePaintAnimationsHandler)
	mux.HandleFunc("GET /approval/live", getApprovalLiveHandler)
	mux.HandleFunc("POST /profile", postProfileHandler)
	mux.HandleFunc("POST /terms", postTermsHandler)
	mux.HandleFunc("POST /logout", postLogoutHandler)
	mux.HandleFunc("POST /admin/logout", postAdminLogoutHandler)

	return mux
}

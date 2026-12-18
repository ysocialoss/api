package features

import (
	"net/http"

	"ysocial.cc/api/internal/admin/features/events"
	"ysocial.cc/api/internal/admin/features/invites"
	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/features.
func Routes() http.Handler {
	mux := http.NewServeMux()

	httpx.Mount(mux, "/events", events.Routes())
	httpx.Mount(mux, "/invites", invites.Routes())

	mux.HandleFunc("GET /{$}", getRootHandler)

	return mux
}

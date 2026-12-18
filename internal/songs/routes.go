package songs

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/songs.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /search", getSearchHandler)
	mux.HandleFunc("POST /{id}/select", postIDSelectHandler)
	mux.HandleFunc("GET /{id}", getIDHandler)
	mux.HandleFunc("GET /covers/{hash}", getCoversHashHandler)
	mux.HandleFunc("GET /{id}/{sub}", idSubrouteHandler)

	return mux
}

// idSubrouteHandler serves GET /{id}/<name>. Go's mux can't hold /{id}/preview next to
// /covers/{hash}, so this switch picks the handler instead. /covers/{hash} still wins,
// as it did in Express.
func idSubrouteHandler(w http.ResponseWriter, r *http.Request) {
	switch r.PathValue("sub") {
	case "preview":
		getIDPreviewHandler(w, r)
	default:
		httpx.Error(w, http.StatusNotFound, "route_not_found")
	}
}

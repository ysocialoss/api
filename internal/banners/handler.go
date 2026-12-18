package banners

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// postGifsSearchHandler handles POST /api/banners/gifs/search (auth: profile owner).
// Port of api/src/banners.ts:22.
func postGifsSearchHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postGifsHandler handles POST /api/banners/gifs (auth: profile owner).
// Port of api/src/banners.ts:34.
func postGifsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putMeHandler handles PUT /api/banners/me (auth: profile owner).
// Port of api/src/banners.ts:52.
func putMeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteMeHandler handles DELETE /api/banners/me (auth: profile owner).
// Port of api/src/banners.ts:59.
func deleteMeHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getFileHandler handles GET /api/banners/{file} (auth: public).
// Port of api/src/banners.ts:69.
func getFileHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

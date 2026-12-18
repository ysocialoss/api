package changelog

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/changelog (auth: staff).
// Port of api/src/admin-changelog.ts:12.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getUnreleasedHandler handles GET /api/admin/changelog/unreleased (auth: staff).
// Port of api/src/admin-changelog.ts:18.
func getUnreleasedHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRootHandler handles POST /api/admin/changelog (auth: staff (write)).
// Port of api/src/admin-changelog.ts:25.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postReleasesHandler handles POST /api/admin/changelog/releases (auth: admin (write)).
// Port of api/src/admin-changelog.ts:36.
func postReleasesHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchIDHandler handles PATCH /api/admin/changelog/{id} (auth: staff (write)).
// Port of api/src/admin-changelog.ts:61.
func patchIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/admin/changelog/{id} (auth: staff (write)).
// Port of api/src/admin-changelog.ts:73.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

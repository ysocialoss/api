package contact

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/contact (auth: staff).
// Port of api/src/admin-contact.ts:20.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchIDHandler handles PATCH /api/admin/contact/{id} (auth: admin (write)).
// Port of api/src/admin-contact.ts:39.
func patchIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/admin/contact/{id} (auth: admin (write)).
// Port of api/src/admin-contact.ts:53.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

package payments

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRootHandler handles GET /api/admin/payments (auth: admin).
// Port of api/src/admin-payments.ts:46.
func getRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postRootHandler handles POST /api/admin/payments (auth: admin (write)).
// Port of api/src/admin-payments.ts:53.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// patchIDHandler handles PATCH /api/admin/payments/{id} (auth: admin (write)).
// Port of api/src/admin-payments.ts:67.
func patchIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteIDHandler handles DELETE /api/admin/payments/{id} (auth: admin (write)).
// Port of api/src/admin-payments.ts:86.
func deleteIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

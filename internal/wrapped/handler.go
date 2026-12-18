package wrapped

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getYearHandler handles GET /api/wrapped/{year} (auth: approved user).
// Port of api/src/wrapped.ts:299.
func getYearHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

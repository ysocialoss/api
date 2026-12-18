package advent

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getRewardsHandler handles GET /api/advent/rewards (auth: approved user).
// Port of api/src/advent.ts:46.
func getRewardsHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// putRewardsYearDayHandler handles PUT /api/advent/rewards/{year}/{day} (auth: user).
// Port of api/src/advent.ts:51.
func putRewardsYearDayHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getYearHandler handles GET /api/advent/{year} (auth: approved user).
// Port of api/src/advent.ts:68.
func getYearHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postYearDayHandler handles POST /api/advent/{year}/{day} (auth: user).
// Port of api/src/advent.ts:75.
func postYearDayHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

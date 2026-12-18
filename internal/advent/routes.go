package advent

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/advent.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /rewards", getRewardsHandler)
	mux.HandleFunc("PUT /rewards/{year}/{day}", putRewardsYearDayHandler)
	mux.HandleFunc("GET /{year}", getYearHandler)
	mux.HandleFunc("POST /{year}/{day}", postYearDayHandler)

	return mux
}

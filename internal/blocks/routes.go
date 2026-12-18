package blocks

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/blocks.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("PUT /{handle}", putHandleHandler)
	mux.HandleFunc("DELETE /{handle}", deleteHandleHandler)

	return mux
}

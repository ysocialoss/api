package me

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/me.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /export", getExportHandler)

	return mux
}

package me

import "net/http"

// Routes is mounted at /api/me.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /export", getExportHandler)

	return mux
}

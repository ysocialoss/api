package me

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// getExportHandler handles GET /api/me/export (auth: session).
// Port of api/src/data-export.ts:146.
func getExportHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

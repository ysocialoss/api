package events

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/admin/features/events.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("GET /{id}", getIDHandler)
	mux.HandleFunc("PATCH /{id}", patchIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)
	mux.HandleFunc("GET /{id}/stages", getIDStagesHandler)
	mux.HandleFunc("PUT /{id}/stages", putIDStagesHandler)
	mux.HandleFunc("PUT /{id}/override", putIDOverrideHandler)
	mux.HandleFunc("POST /{id}/assets", postIDAssetsHandler)
	mux.HandleFunc("GET /{id}/assets/{assetId}", getIDAssetsAssetIDHandler)
	mux.HandleFunc("GET /{id}/submissions", getIDSubmissionsHandler)
	mux.HandleFunc("GET /{id}/submissions/{submissionId}/images/{imageId}", getIDSubmissionsSubmissionIDImagesImageIDHandler)
	mux.HandleFunc("PATCH /{id}/submissions/{submissionId}", patchIDSubmissionsSubmissionIDHandler)
	mux.HandleFunc("GET /{id}/winners", getIDWinnersHandler)
	mux.HandleFunc("POST /{id}/winners", postIDWinnersHandler)
	mux.HandleFunc("DELETE /{id}/winners", deleteIDWinnersHandler)

	return mux
}

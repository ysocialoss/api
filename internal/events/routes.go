package events

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/events.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /{slug}", getSlugHandler)
	mux.HandleFunc("GET /{slug}/submissions", getSlugSubmissionsHandler)
	mux.HandleFunc("GET /{slug}/results", getSlugResultsHandler)
	mux.HandleFunc("GET /{slug}/assets/{id}", getSlugAssetsIDHandler)
	mux.HandleFunc("GET /{slug}/images/{id}", getSlugImagesIDHandler)
	mux.HandleFunc("POST /{slug}/submission-images", postSlugSubmissionImagesHandler)
	mux.HandleFunc("DELETE /{slug}/submission-images/{id}", deleteSlugSubmissionImagesIDHandler)
	mux.HandleFunc("POST /{slug}/my-submissions", postSlugMySubmissionsHandler)
	mux.HandleFunc("PUT /{slug}/my-submissions/{id}", putSlugMySubmissionsIDHandler)
	mux.HandleFunc("DELETE /{slug}/my-submissions/{id}", deleteSlugMySubmissionsIDHandler)
	mux.HandleFunc("PUT /{slug}/votes/{submissionId}", putSlugVotesSubmissionIDHandler)
	mux.HandleFunc("DELETE /{slug}/votes/{submissionId}", deleteSlugVotesSubmissionIDHandler)

	return mux
}

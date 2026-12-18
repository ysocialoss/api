package posts

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// Routes is mounted at /api/posts.
func Routes() http.Handler {
	mux := httpx.NewMux()

	mux.HandleFunc("GET /{$}", getRootHandler)
	mux.HandleFunc("GET /poll-results", getPollResultsHandler)
	mux.HandleFunc("GET /states", getStatesHandler)
	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("GET /saved", getSavedHandler)
	mux.HandleFunc("GET /{id}", getIDHandler)
	mux.HandleFunc("POST /{id}/translate", postIDTranslateHandler)
	mux.HandleFunc("GET /{id}/link-previews", getIDLinkPreviewsHandler)
	mux.HandleFunc("GET /{id}/link-preview-image/{key}", getIDLinkPreviewImageKeyHandler)
	mux.HandleFunc("GET /{id}/link-preview-icon/{key}", getIDLinkPreviewIconKeyHandler)
	mux.HandleFunc("GET /{id}/thread", getIDThreadHandler)
	mux.HandleFunc("GET /{id}/edits", getIDEditsHandler)
	mux.HandleFunc("GET /{id}/replies", getIDRepliesHandler)
	mux.HandleFunc("PUT /{id}/poll/vote", putIDPollVoteHandler)
	mux.HandleFunc("GET /{id}/poll/voters", getIDPollVotersHandler)
	mux.HandleFunc("GET /{id}/activity", getIDActivityHandler)
	mux.HandleFunc("POST /{id}/replies", postIDRepliesHandler)
	mux.HandleFunc("PUT /{id}/like", putIDLikeHandler)
	mux.HandleFunc("DELETE /{id}/like", deleteIDLikeHandler)
	mux.HandleFunc("PUT /{id}/repost", putIDRepostHandler)
	mux.HandleFunc("DELETE /{id}/repost", deleteIDRepostHandler)
	mux.HandleFunc("PUT /{id}/save", putIDSaveHandler)
	mux.HandleFunc("DELETE /{id}/save", deleteIDSaveHandler)
	mux.HandleFunc("PUT /{id}/pin", putIDPinHandler)
	mux.HandleFunc("DELETE /{id}/pin", deleteIDPinHandler)
	mux.HandleFunc("PATCH /{id}", patchIDHandler)
	mux.HandleFunc("DELETE /{id}", deleteIDHandler)

	return mux
}

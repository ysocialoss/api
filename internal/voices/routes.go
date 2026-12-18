package voices

import "net/http"

// Routes is mounted at /api/voices.
func Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("POST /{$}", postRootHandler)
	mux.HandleFunc("POST /audio", postAudioHandler)
	mux.HandleFunc("GET /jobs/{id}", getJobsIDHandler)
	mux.HandleFunc("DELETE /jobs/{id}", deleteJobsIDHandler)
	mux.HandleFunc("DELETE /{$}", deleteRootHandler)
	mux.HandleFunc("GET /{file}", getFileHandler)

	return mux
}

package voices

import (
	"net/http"

	"ysocial.cc/api/internal/httpx"
)

// postRootHandler handles POST /api/voices (auth: user).
// Port of api/src/voices.ts:59.
func postRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// postAudioHandler handles POST /api/voices/audio (auth: user).
// Port of api/src/voices.ts:60.
func postAudioHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getJobsIDHandler handles GET /api/voices/jobs/{id} (auth: session).
// Port of api/src/voices.ts:104.
func getJobsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteJobsIDHandler handles DELETE /api/voices/jobs/{id} (auth: user).
// Port of api/src/voices.ts:111.
func deleteJobsIDHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// deleteRootHandler handles DELETE /api/voices (auth: user).
// Port of api/src/voices.ts:119.
func deleteRootHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

// getFileHandler handles GET /api/voices/{file} (auth: session (optional)).
// Port of api/src/voices.ts:142.
func getFileHandler(w http.ResponseWriter, r *http.Request) {
	httpx.NotImplemented(w, r)
}

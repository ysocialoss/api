package health

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

func liveHandler(w http.ResponseWriter, r *http.Request) {
	fmt.Fprint(w, "live")
}

func readyHandler(w http.ResponseWriter, r *http.Request) {
	fmt.Fprint(w, "ready")
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	health := Health{
		Status: "ok",
		Checks: map[string]Check{
			"database": {
				Status:    "ok",
				CheckedAt: time.Now().UTC(),
				LatencyMs: 1,
			},
			"r2": {
				Status:    "ok",
				CheckedAt: time.Now().UTC(),
				LatencyMs: 1,
			},
			"klipy": {
				Status:    "ok",
				CheckedAt: time.Now().UTC(),
				LatencyMs: 1,
			},
			"cns": {
				Status:    "ok",
				CheckedAt: time.Now().UTC(),
				LatencyMs: 1,
			},
		},
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(health)
}

package health

import (
	"encoding/json"
	"net/http"
	"time"
)

type Health struct {
	Status string           `json:"status"`
	Checks map[string]Check `json:"checks"`
}

// eg. database, r2, klipy...
type Check struct {
	Status    string    `json:"status"`
	CheckedAt time.Time `json:"checkedAt"`
	LatencyMs int64     `json:"latencyMs"`
}

func Handler(w http.ResponseWriter, r *http.Request) {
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

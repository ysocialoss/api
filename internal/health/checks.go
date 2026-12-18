package health

import "time"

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

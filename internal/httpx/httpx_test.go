package httpx

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestNotFound builds a small copy of the router in cmd/api/main.go (one mounted
// package plus the top-level /api catch-all) and checks that every kind of miss
// answers with the JSON 404, while a real route still reaches its handler.
func TestNotFound(t *testing.T) {
	// A route package, built the way every Routes() function builds its mux.
	feed := NewMux()
	feed.HandleFunc("GET /following", NotImplemented)

	// The top-level mux, wired the way main.go wires it.
	top := http.NewServeMux()
	Mount(top, "/api/feed", feed)
	top.HandleFunc("/api/", NotFound)
	top.HandleFunc("/api", NotFound)

	tests := []struct {
		name       string
		method     string
		path       string
		wantStatus int
		wantError  string
	}{
		// Guards against the catch-all swallowing routes that do exist.
		{"real route still works", "GET", "/api/feed/following", 501, "not_implemented"},
		// Handled by the top-level "/api/" pattern.
		{"unknown top-level api path", "GET", "/api/nope", 404, "route_not_found"},
		// Handled by the top-level "/api" pattern, with no redirect to "/api/".
		{"bare /api", "GET", "/api", 404, "route_not_found"},
		// Mount hands this to the feed mux, so only NewMux's "/" can answer it.
		{"unknown path inside a package", "GET", "/api/feed/nope", 404, "route_not_found"},
		// Mount serves the bare prefix as "/" and feed has no "GET /{$}" route.
		{"bare mount prefix", "GET", "/api/feed", 404, "route_not_found"},
		// The "/" catch-all matches any method, so this is a 404, not Go's 405.
		{"wrong method", "POST", "/api/feed/following", 404, "route_not_found"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// httptest calls the handler directly, without starting a server.
			w := httptest.NewRecorder()
			top.ServeHTTP(w, httptest.NewRequest(tt.method, tt.path, nil))

			if w.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", w.Code, tt.wantStatus)
			}
			if ct := w.Header().Get("Content-Type"); ct != "application/json" {
				t.Errorf("Content-Type = %q, want application/json", ct)
			}

			// Every API error has the shape {"error": "<code>"}.
			var body struct {
				Error string `json:"error"`
			}
			if err := json.NewDecoder(w.Body).Decode(&body); err != nil {
				t.Fatalf("body is not JSON: %v", err)
			}
			if body.Error != tt.wantError {
				t.Errorf("error = %q, want %q", body.Error, tt.wantError)
			}
		})
	}
}

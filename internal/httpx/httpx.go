// Package httpx holds small helpers shared by the route packages.
package httpx

import (
	"encoding/json"
	"net/http"
	"strings"
)

// Error writes {"error": code} with the given status, the shape every API error uses.
func Error(w http.ResponseWriter, status int, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": code})
}

// NotImplemented answers routes that have not been ported yet.
func NotImplemented(w http.ResponseWriter, r *http.Request) {
	Error(w, http.StatusNotImplemented, "not_implemented")
}

// Mount serves h at prefix and everything below it, with prefix stripped.
// Unlike mux.Handle(prefix+"/", http.StripPrefix(...)), the bare prefix is served too
// (as "/", so it matches "GET /{$}") instead of being redirected to prefix+"/".
func Mount(mux *http.ServeMux, prefix string, h http.Handler) {
	prefix = strings.TrimSuffix(prefix, "/")
	strip := http.StripPrefix(prefix, h)
	mux.Handle(prefix+"/", strip)
	mux.HandleFunc(prefix, func(w http.ResponseWriter, r *http.Request) {
		r2 := new(http.Request)
		*r2 = *r
		u := *r.URL
		u.Path, u.RawPath = "/", ""
		r2.URL = &u
		h.ServeHTTP(w, r2)
	})
}

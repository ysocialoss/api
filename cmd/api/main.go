package main

import (
	"log"
	"net/http"

	"ysocial.cc/api/internal/config"
	"ysocial.cc/api/internal/health"
)

func main() {
	cfg := config.Load()

	mux := http.NewServeMux()

	// routers
	mux.HandleFunc("GET /health", health.Handler)

	log.Printf("Listening on :%s", cfg.Port)
	err := http.ListenAndServe(":"+cfg.Port, mux)
	if err != nil {
		log.Fatal(err)
	}
}

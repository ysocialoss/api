package main

import (
	"fmt"
	"log"
	"net/http"
)

func healthHandler(w http.ResponseWriter, r *http.Request) {
	fmt.Fprint(w, "Healthy!!")
}

func main() {
	mux := http.NewServeMux()

	// routers
	mux.HandleFunc("GET /health", healthHandler)

	log.Print("Listening on :3001")
	err := http.ListenAndServe(":3001", mux)
	if err != nil {
		log.Fatal(err)
	}
}

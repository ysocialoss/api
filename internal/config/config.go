package config

import (
	"log"
	"os"

	"github.com/joho/godotenv"
)

type Config struct {
	Port string
}

func Load() Config {
	err := godotenv.Load()
	if err != nil {
		log.Printf(".env doesn't exist / could not be read. (%v)", err)
	}

	var cfg Config

	cfg.Port = os.Getenv("PORT")

	if cfg.Port == "" {
		cfg.Port = "3100"
	}

	return cfg
}

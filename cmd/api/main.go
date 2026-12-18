package main

import (
	"fmt"
	"log"
	"net/http"

	"ysocial.cc/api/internal/admin"
	"ysocial.cc/api/internal/advent"
	"ysocial.cc/api/internal/auth"
	"ysocial.cc/api/internal/avatars"
	"ysocial.cc/api/internal/banners"
	"ysocial.cc/api/internal/blocks"
	"ysocial.cc/api/internal/celebrations"
	"ysocial.cc/api/internal/changelog"
	"ysocial.cc/api/internal/config"
	"ysocial.cc/api/internal/connections"
	"ysocial.cc/api/internal/contact"
	"ysocial.cc/api/internal/dms"
	"ysocial.cc/api/internal/domains"
	"ysocial.cc/api/internal/drafts"
	"ysocial.cc/api/internal/events"
	"ysocial.cc/api/internal/feed"
	"ysocial.cc/api/internal/gifs"
	"ysocial.cc/api/internal/github"
	"ysocial.cc/api/internal/health"
	"ysocial.cc/api/internal/httpx"
	"ysocial.cc/api/internal/invites"
	"ysocial.cc/api/internal/legal"
	"ysocial.cc/api/internal/live"
	"ysocial.cc/api/internal/me"
	"ysocial.cc/api/internal/moderation"
	"ysocial.cc/api/internal/notifications"
	"ysocial.cc/api/internal/og"
	"ysocial.cc/api/internal/paints"
	"ysocial.cc/api/internal/postimages"
	"ysocial.cc/api/internal/posts"
	"ysocial.cc/api/internal/profiles"
	"ysocial.cc/api/internal/reports"
	"ysocial.cc/api/internal/root"
	"ysocial.cc/api/internal/search"
	"ysocial.cc/api/internal/songs"
	"ysocial.cc/api/internal/topics"
	"ysocial.cc/api/internal/voicechats"
	"ysocial.cc/api/internal/voices"
	"ysocial.cc/api/internal/webhooks"
	"ysocial.cc/api/internal/wrapped"
)

func say(name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "%s (it saw path %q)", name, r.URL.Path)
	}
}

func main() {
	cfg := config.Load()

	mux := http.NewServeMux()

	// routers
	health.Routes(mux)
	root.Routes(mux)

	// Unknown API paths answer in JSON, like every other API error.
	// "/api/" catches /api/nope; more specific patterns such as /api/status and
	// the mounts below still win. The bare "/api" would otherwise be redirected
	// to "/api/" first. /auth needs no line here: Mount already registers both
	// "/auth/" and "/auth" (registering them again would panic), and its own
	// mux comes from httpx.NewMux, which answers unknown paths itself.
	mux.HandleFunc("/api/", httpx.NotFound)
	mux.HandleFunc("/api", httpx.NotFound)
	httpx.Mount(mux, "/api/admin", admin.Routes())
	httpx.Mount(mux, "/api/advent", advent.Routes())
	httpx.Mount(mux, "/api/avatars", avatars.Routes())
	httpx.Mount(mux, "/api/banners", banners.Routes())
	httpx.Mount(mux, "/api/blocks", blocks.Routes())
	httpx.Mount(mux, "/api/celebrations", celebrations.Routes())
	httpx.Mount(mux, "/api/changelog", changelog.Routes())
	httpx.Mount(mux, "/api/connections", connections.Routes())
	httpx.Mount(mux, "/api/contact", contact.Routes())
	httpx.Mount(mux, "/api/dms", dms.Routes())
	httpx.Mount(mux, "/api/domains", domains.Routes())
	httpx.Mount(mux, "/api/drafts", drafts.Routes())
	httpx.Mount(mux, "/api/events", events.Routes())
	httpx.Mount(mux, "/api/feed", feed.Routes())
	httpx.Mount(mux, "/api/gifs", gifs.Routes())
	httpx.Mount(mux, "/api/github", github.Routes())
	httpx.Mount(mux, "/api/invites", invites.Routes())
	httpx.Mount(mux, "/api/legal", legal.Routes())
	httpx.Mount(mux, "/api/live", live.Routes())
	httpx.Mount(mux, "/api/me", me.Routes())
	httpx.Mount(mux, "/api/moderation", moderation.Routes())
	httpx.Mount(mux, "/api/notifications", notifications.Routes())
	httpx.Mount(mux, "/api/og", og.Routes())
	httpx.Mount(mux, "/api/paints", paints.Routes())
	httpx.Mount(mux, "/api/post-images", postimages.Routes())
	httpx.Mount(mux, "/api/posts", posts.Routes())
	httpx.Mount(mux, "/api/profiles", profiles.Routes())
	httpx.Mount(mux, "/api/reports", reports.Routes())
	httpx.Mount(mux, "/api/search", search.Routes())
	httpx.Mount(mux, "/api/songs", songs.Routes())
	httpx.Mount(mux, "/api/topics", topics.Routes())
	httpx.Mount(mux, "/api/voice-chats", voicechats.Routes())
	httpx.Mount(mux, "/api/voices", voices.Routes())
	httpx.Mount(mux, "/api/wrapped", wrapped.Routes())
	httpx.Mount(mux, "/auth", auth.Routes())
	httpx.Mount(mux, "/webhooks", webhooks.Routes())

	log.Printf("Listening on :%s", cfg.Port)
	err := http.ListenAndServe(":"+cfg.Port, mux)
	if err != nil {
		log.Fatal(err)
	}
}

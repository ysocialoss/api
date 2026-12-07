-- Fixed-window request counters shared by all API replicas. Unlogged: the counters are
-- short-lived, so they skip the WAL and are simply empty again after a crash.
CREATE UNLOGGED TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp (3) with time zone NOT NULL,
	"hits" integer NOT NULL
);

-- Admin payment calendar: recurring costs, who pays them and when. Due dates are derived
-- from starts_on and frequency, so only the schedule is stored.
CREATE TABLE "payment_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"payer" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" text NOT NULL,
	"frequency" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"notes" text DEFAULT '' NOT NULL,
	"author_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_schedules_name_check" CHECK (char_length("payment_schedules"."name") between 1 and 120),
	CONSTRAINT "payment_schedules_payer_check" CHECK (char_length("payment_schedules"."payer") between 1 and 120),
	CONSTRAINT "payment_schedules_amount_check" CHECK ("payment_schedules"."amount" >= 0),
	CONSTRAINT "payment_schedules_currency_check" CHECK ("payment_schedules"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "payment_schedules_frequency_check" CHECK ("payment_schedules"."frequency" in ('daily', 'monthly', 'bimonthly', 'yearly', 'biennial')),
	CONSTRAINT "payment_schedules_ends_on_check" CHECK ("payment_schedules"."ends_on" is null or "payment_schedules"."ends_on" >= "payment_schedules"."starts_on"),
	CONSTRAINT "payment_schedules_notes_check" CHECK (char_length("payment_schedules"."notes") <= 2000)
);--> statement-breakpoint
ALTER TABLE "payment_schedules" ADD CONSTRAINT "payment_schedules_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_schedules_starts_on_idx" ON "payment_schedules" USING btree ("starts_on");

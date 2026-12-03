-- Homepage "Try a live demo": demo workspaces, and the bookings that are the
-- sales leads (admin connection only, like checkout_orders).
ALTER TABLE "tenants" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "demo_bookings" (
  "id"              TEXT NOT NULL,
  "token"           TEXT NOT NULL,
  "name"            TEXT NOT NULL,
  "email"           TEXT NOT NULL,
  "phone"           TEXT NOT NULL,
  "company"         TEXT,
  "role_title"      TEXT NOT NULL,
  "must_haves"      JSONB NOT NULL DEFAULT '[]',
  "good_to_haves"   JSONB NOT NULL DEFAULT '[]',
  "ip"              TEXT,
  "status"          TEXT NOT NULL DEFAULT 'started',
  "tenant_id"       TEXT,
  "job_id"          TEXT,
  "candidate_id"    TEXT,
  "call_status"     TEXT,
  "score"           DOUBLE PRECISION,
  "recommendation"  TEXT,
  "report"          JSONB,
  "created_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at"      TIMESTAMP(3) NOT NULL,
  CONSTRAINT "demo_bookings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "demo_bookings_token_key" ON "demo_bookings"("token");
CREATE INDEX "demo_bookings_email_idx" ON "demo_bookings"("email");
CREATE INDEX "demo_bookings_phone_idx" ON "demo_bookings"("phone");
CREATE INDEX "demo_bookings_ip_created_at_idx" ON "demo_bookings"("ip", "created_at");
CREATE INDEX "demo_bookings_created_at_idx" ON "demo_bookings"("created_at");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pratibha_app') THEN
    REVOKE ALL ON "demo_bookings" FROM pratibha_app;
  END IF;
END $$;

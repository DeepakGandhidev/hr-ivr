-- Live demo: the WhatsApp code that proves the visitor holds the mobile
-- number they booked with (admin connection only, like demo_bookings).
CREATE TABLE "demo_otps" (
  "id"           TEXT NOT NULL,
  "phone"        TEXT NOT NULL,
  "code_hash"    TEXT NOT NULL,
  "ip"           TEXT,
  "attempts"     INTEGER NOT NULL DEFAULT 0,
  "created_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at"   TIMESTAMP(3) NOT NULL,
  "verified_at"  TIMESTAMP(3),
  "used_at"      TIMESTAMP(3),
  CONSTRAINT "demo_otps_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "demo_otps_phone_created_at_idx" ON "demo_otps"("phone", "created_at");
CREATE INDEX "demo_otps_ip_created_at_idx" ON "demo_otps"("ip", "created_at");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pratibha_app') THEN
    REVOKE ALL ON "demo_otps" FROM pratibha_app;
  END IF;
END $$;

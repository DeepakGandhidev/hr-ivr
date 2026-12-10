-- Messages from the pratibha.tech contact form (admin panel: Enquiries).
CREATE TABLE "enquiries" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "hires_per_year" TEXT NOT NULL,
    "message" TEXT,
    "ip" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "notified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handled_at" TIMESTAMP(3),
    CONSTRAINT "enquiries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "enquiries_created_at_idx" ON "enquiries"("created_at");
CREATE INDEX "enquiries_email_idx" ON "enquiries"("email");

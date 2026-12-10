-- The full demo (JD, CV summary, calls with transcripts and reports), kept on
-- the booking so the admin panel can show it after the demo workspace is erased.
ALTER TABLE "demo_bookings" ADD COLUMN "record" JSONB;

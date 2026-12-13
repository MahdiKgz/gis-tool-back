CREATE TYPE "DrawingReviewStatus" AS ENUM ('pending', 'approved', 'rejected');

ALTER TABLE "cadastral_drawings"
  ADD COLUMN "review_status" "DrawingReviewStatus" NOT NULL DEFAULT 'pending',
  ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN "reviewed_by_id" UUID,
  ADD COLUMN "analysis_id" UUID,
  ADD COLUMN "analysis_revision" INTEGER,
  ADD COLUMN "analyzed_at" TIMESTAMPTZ(6),
  ADD COLUMN "repair_applied_at" TIMESTAMPTZ(6),
  ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "cadastral_drawings_image_id_review_status_idx"
  ON "cadastral_drawings"("image_id", "review_status");

CREATE INDEX "cadastral_drawings_analysis_id_idx"
  ON "cadastral_drawings"("analysis_id");

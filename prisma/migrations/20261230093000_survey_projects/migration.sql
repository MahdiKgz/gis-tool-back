-- CreateTable
CREATE TABLE "survey_projects" (
    "image_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "config" JSONB NOT NULL,

    CONSTRAINT "survey_projects_pkey" PRIMARY KEY ("image_id")
);

-- CreateTable
CREATE TABLE "drawing_snapshots" (
    "image_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    "saved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drawing_snapshots_pkey" PRIMARY KEY ("image_id","user_id","revision")
);

-- CreateTable
CREATE TABLE "drawing_notes" (
    "id" UUID NOT NULL,
    "image_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "shape_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "edge" INTEGER,
    "position" JSONB NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'open',
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drawing_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "drawing_notes_user_id_state_idx" ON "drawing_notes"("user_id", "state");

-- CreateIndex
CREATE INDEX "drawing_notes_image_id_state_idx" ON "drawing_notes"("image_id", "state");

-- AddForeignKey
ALTER TABLE "survey_projects" ADD CONSTRAINT "survey_projects_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "spatial_images"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_snapshots" ADD CONSTRAINT "drawing_snapshots_image_id_user_id_fkey" FOREIGN KEY ("image_id", "user_id") REFERENCES "cadastral_drawings"("image_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drawing_notes" ADD CONSTRAINT "drawing_notes_image_id_user_id_fkey" FOREIGN KEY ("image_id", "user_id") REFERENCES "cadastral_drawings"("image_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed a baseline without guessing who last edited an existing drawing.
INSERT INTO drawing_snapshots(image_id,user_id,revision,actor_id,action,document,saved_at)
SELECT image_id,user_id,revision,user_id,'baseline',features,updated_at FROM cadastral_drawings;

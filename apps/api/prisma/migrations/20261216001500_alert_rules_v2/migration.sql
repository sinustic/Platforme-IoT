-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AlertKind" ADD VALUE 'RATE';
ALTER TYPE "AlertKind" ADD VALUE 'STATE';

-- AlterTable
ALTER TABLE "alert_rules" ADD COLUMN     "duration_minutes" INTEGER,
ADD COLUMN     "escalate_sms_to" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "hysteresis" DOUBLE PRECISION,
ADD COLUMN     "last_test_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_test_ok" BOOLEAN,
ADD COLUMN     "max_repeats" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "repeat_minutes" INTEGER,
ADD COLUMN     "state_value" TEXT,
ADD COLUMN     "threshold_high" DOUBLE PRECISION,
ADD COLUMN     "window_minutes" INTEGER;

-- AlterTable
ALTER TABLE "alerts" ADD COLUMN     "last_notified_at" TIMESTAMPTZ(3),
ADD COLUMN     "reminder_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "rule_id" UUID,
ALTER COLUMN "alert_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "alert_conditions" (
    "rule_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "since" TIMESTAMPTZ(3) NOT NULL,
    "value" JSONB,

    CONSTRAINT "alert_conditions_pkey" PRIMARY KEY ("rule_id","device_id")
);

-- CreateIndex
CREATE INDEX "notifications_rule_id_idx" ON "notifications"("rule_id");

-- AddForeignKey
ALTER TABLE "alert_conditions" ADD CONSTRAINT "alert_conditions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_conditions" ADD CONSTRAINT "alert_conditions_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;


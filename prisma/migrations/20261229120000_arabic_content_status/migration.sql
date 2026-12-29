-- Content Calendar: marks a post as having Arabic content, which an outside team writes, and tracks the request to them.
-- Adds an enum and a nullable column only; existing rows stay null (not Arabic).
CREATE TYPE "ArabicContentStatus" AS ENUM ('NOT_REQUESTED', 'REQUESTED', 'RECEIVED');
ALTER TABLE "tasks" ADD COLUMN "arabic_content_status" "ArabicContentStatus";

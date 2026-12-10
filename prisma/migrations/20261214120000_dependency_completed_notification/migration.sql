-- Task Completion Notifications: a Content or Design task's completion is sent to the people waiting on it and the
-- project's Dependency Tracker as its own notification type (counted in the recipient's badge, and linked to the
-- Dependency Tracker's read-only view for a tracker). Purely additive — one new enum value.
ALTER TYPE "NotificationType" ADD VALUE 'DEPENDENCY_COMPLETED';

-- Tagging in comments: a person @mentioned in a task comment gets their own notification type (always filed under
-- "My notifications", never "Team updates"). Mentions themselves live inside the comment text, so nothing else
-- changes. Purely additive — one new enum value.
ALTER TYPE "NotificationType" ADD VALUE 'MENTIONED';

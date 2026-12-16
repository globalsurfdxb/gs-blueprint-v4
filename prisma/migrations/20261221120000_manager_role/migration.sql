-- Manager: a role below Admin (shown as "Super Admin"). Agency-wide like Admin, minus Users & Roles,
-- Roles & Permissions and Backups. Adds an enum value only; no existing row changes.
ALTER TYPE "RoleName" ADD VALUE 'MANAGER' AFTER 'ADMIN';

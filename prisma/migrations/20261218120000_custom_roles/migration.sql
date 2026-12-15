-- Custom roles: an Admin can add a role (Admin → Roles & Permissions → Add role), e.g. "QA Tester"
-- based on Contributor. A custom role takes its team/cluster authority from the built-in role it is
-- based on, and has its own account-wide permissions.
--
-- Additive only: two new tables and one new NULLABLE column on user_roles. Every existing user keeps
-- custom_role_id = NULL, i.e. their built-in role exactly as before, so no one's access changes when
-- this is applied.

-- AlterTable
ALTER TABLE "user_roles" ADD COLUMN     "custom_role_id" TEXT;

-- CreateTable
CREATE TABLE "custom_roles" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "base_role" "RoleName" NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_role_permissions" (
    "id" TEXT NOT NULL,
    "custom_role_id" TEXT NOT NULL,
    "permission" TEXT NOT NULL,

    CONSTRAINT "custom_role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "custom_roles_name_key" ON "custom_roles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "custom_role_permissions_custom_role_id_permission_key" ON "custom_role_permissions"("custom_role_id", "permission");

-- CreateIndex
CREATE INDEX "user_roles_custom_role_id_idx" ON "user_roles"("custom_role_id");

-- AddForeignKey
ALTER TABLE "custom_roles" ADD CONSTRAINT "custom_roles_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_role_permissions" ADD CONSTRAINT "custom_role_permissions_custom_role_id_fkey" FOREIGN KEY ("custom_role_id") REFERENCES "custom_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey: a custom role that people still hold can't be deleted (the app moves them first).
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_custom_role_id_fkey" FOREIGN KEY ("custom_role_id") REFERENCES "custom_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

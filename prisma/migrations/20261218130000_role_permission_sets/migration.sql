-- Permission Sets switched on for a whole role (Admin → Roles & Permissions → a role → Permission Sets).
-- Everyone holding the role gets the set's permissions on top of the role's own.
--
-- Additive only: one new table, empty. Nothing existing changes, so no one's access changes when this is
-- applied. Sets assigned to individual people (user_access_roles) keep working exactly as before.

-- CreateTable
CREATE TABLE "role_access_roles" (
    "id" TEXT NOT NULL,
    "role" "RoleName",
    "custom_role_id" TEXT,
    "access_role_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_access_roles_pkey" PRIMARY KEY ("id"),
    -- Exactly one target: a built-in role, or a custom role.
    CONSTRAINT "role_access_roles_one_target" CHECK (("role" IS NULL) <> ("custom_role_id" IS NULL))
);

-- CreateIndex
CREATE INDEX "role_access_roles_access_role_id_idx" ON "role_access_roles"("access_role_id");

-- CreateIndex
CREATE UNIQUE INDEX "role_access_roles_role_access_role_id_key" ON "role_access_roles"("role", "access_role_id");

-- CreateIndex
CREATE UNIQUE INDEX "role_access_roles_custom_role_id_access_role_id_key" ON "role_access_roles"("custom_role_id", "access_role_id");

-- AddForeignKey
ALTER TABLE "role_access_roles" ADD CONSTRAINT "role_access_roles_custom_role_id_fkey" FOREIGN KEY ("custom_role_id") REFERENCES "custom_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_access_roles" ADD CONSTRAINT "role_access_roles_access_role_id_fkey" FOREIGN KEY ("access_role_id") REFERENCES "access_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

import { redirect } from "next/navigation";

/** Old address of Admin → Roles & Permissions, kept so bookmarks and older links still land in the right place. */
export default async function OldRolesAndPermissionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  redirect(tab === "sets" ? "/admin/roles/permission-sets" : "/admin/roles");
}

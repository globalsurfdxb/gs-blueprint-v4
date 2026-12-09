"use client";

import { ActionForm } from "@/components/action-form";

export function DeleteBackupButton({
  filename,
  action,
}: {
  filename: string;
  action: (formData: FormData) => void;
}) {
  return (
    <ActionForm
      action={action}
      successMessage="Backup deleted."
      onSubmit={(e) => {
        if (!confirm(`Delete the backup "${filename}"? The stored copy is removed for good and cannot be recovered.`)) {
          e.preventDefault();
        }
      }}
    >
      <button type="submit" className="px-1 py-2.5 text-xs text-gs-gray hover:text-gs-red hover:underline">
        Delete
      </button>
    </ActionForm>
  );
}

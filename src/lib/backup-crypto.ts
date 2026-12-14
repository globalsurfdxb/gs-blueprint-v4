import crypto from "node:crypto";

// Encryption for stored backups (AES-256-GCM), shared by the app (src/lib/backup.ts) and the restore script
// (prisma/restore-backup.ts) so both always agree on the format. Pure Node — no server-only import — so the script
// can use it outside Next.js.
//
// Layout of an encrypted backup: [ 12-byte IV | 16-byte GCM auth tag | ciphertext ].
// The 32-byte key is the SHA-256 of the passphrase (BACKUP_ENCRYPTION_KEY), so any string works as the key.
// Changing this format would make every existing encrypted backup unreadable.

function keyFrom(passphrase: string): Buffer {
  if (!passphrase) throw new Error("No backup encryption key was given.");
  return crypto.createHash("sha256").update(passphrase).digest();
}

export function encryptBackup(plaintext: Buffer, passphrase: string): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFrom(passphrase), iv);
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]);
}

/** Throws if the key is wrong or the file was altered (GCM authentication fails). */
export function decryptBackup(buf: Buffer, passphrase: string): Buffer {
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFrom(passphrase), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

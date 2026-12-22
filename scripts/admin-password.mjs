#!/usr/bin/env node
/* Hash a password for the Studio admin:  npm run admin:password -- "a long unique passphrase"
   Prints an ADMIN_PASSWORD_HASH value to paste into .env.local or the host's environment variables. */
import { hashPassword } from "../server/admin/auth.mjs";

const password = process.argv[2] || process.env.ADMIN_PASSWORD || "";
if (password.length < 12) {
  console.error('Usage: npm run admin:password -- "a password of at least 12 characters"');
  process.exit(1);
}
console.log(`ADMIN_PASSWORD_HASH=${hashPassword(password)}`);

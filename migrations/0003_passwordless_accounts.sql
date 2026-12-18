-- Creator accounts use email codes. Do not store password hashes.
ALTER TABLE users DROP COLUMN password_hash;

-- Creators prove a profile is theirs by putting this code in its bio; staff check it by hand.
ALTER TABLE social_accounts ADD COLUMN verification_code TEXT;
UPDATE social_accounts SET verification_code = 'SALT-' || upper(hex(randomblob(3))) WHERE verification_code IS NULL;

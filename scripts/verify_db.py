#!/usr/bin/env python3
"""Exercise the schema rules using only Python's built-in SQLite driver."""

import sqlite3
import unittest
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
SQL = "\n".join(path.read_text() for path in sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql")))
NOW = 1_800_000_000
DUMMY_HASH = "pbkdf2-sha256$600000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"


class DatabaseRules(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript(SQL)
        db = self.db
        db.execute("INSERT INTO users(id,email,display_name,status,email_verified_at,password_hash) VALUES (?,?,?,?,?,?)",
                   ("creator", "creator@example.com", "Creator", "active", NOW, DUMMY_HASH))
        db.execute("INSERT INTO users(id,email,display_name,status,email_verified_at,password_hash) VALUES (?,?,?,?,?,?)",
                   ("other", "other@example.com", "Other", "active", NOW, DUMMY_HASH))
        db.execute("INSERT INTO users(id,email,display_name,status,email_verified_at,password_hash) VALUES (?,?,?,?,?,?)",
                   ("admin", "admin@example.com", "Admin", "active", NOW, DUMMY_HASH))
        db.execute("INSERT INTO admin_members(user_id,role) VALUES (?,?)", ("admin", "owner"))
        db.execute("INSERT INTO brands(id,name) VALUES (?,?)", ("brand", "Test Brand"))
        db.execute(
            "INSERT INTO campaigns(id,brand_id,title,slug,category,campaign_type,status,"
            "published_at,rate_paisa_per_1000,max_payout_paisa,total_budget_paisa) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            ("campaign", "brand", "Test Campaign", "test-campaign", "Music", "clipping",
             "published", NOW, 100, 5000, 6000),
        )
        db.execute("INSERT INTO campaign_platforms VALUES (?,?)", ("campaign", "tiktok"))
        db.execute("INSERT INTO campaign_sources(campaign_id,source_type,internal_notes) VALUES (?,?,?)",
                   ("campaign", "direct_brand", "Never public"))
        db.execute("INSERT INTO campaign_memberships(campaign_id,user_id) VALUES (?,?)",
                   ("campaign", "creator"))
        db.execute("INSERT INTO social_accounts(id,user_id,platform,handle,profile_url) "
                   "VALUES (?,?,?,?,?)",
                   ("social", "creator", "tiktok", "creator", "https://tiktok.com/@creator"))
        self.add_clip("clip", "https://tiktok.com/@creator/video/1")
        db.execute("INSERT INTO view_snapshots(id,clip_id,observed_views,eligible_views,source,"
                   "recorded_by_admin_id,observed_at) VALUES (?,?,?,?,?,?,?)",
                   ("views", "clip", 40000, 30000, "manual", "admin", NOW))

    def tearDown(self):
        self.db.close()

    def add_clip(self, clip_id, url):
        self.db.execute(
            "INSERT INTO clips(id,campaign_id,user_id,social_account_id,platform,posted_url,status,"
            "approved_rate_paisa_per_1000,approved_cap_paisa,approved_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?)",
            (clip_id, "campaign", "creator", "social", "tiktok", url, "approved", 100, 5000, NOW),
        )

    def credit(self, entry_id, amount, clip="clip", snapshot="views"):
        self.db.execute(
            "INSERT INTO earnings_ledger(id,user_id,clip_id,view_snapshot_id,entry_type,"
            "amount_paisa,idempotency_key) VALUES (?,?,?,?,?,?,?)",
            (entry_id, "creator", clip, snapshot, "earning_credit", amount, "credit:" + entry_id),
        )

    def destination(self):
        self.db.execute(
            "INSERT INTO payout_destinations(id,user_id,method,masked_label,encrypted_details,"
            "key_version,verified_at) VALUES (?,?,?,?,?,?,?)",
            ("wallet", "creator", "esewa", "eSewa ••1234", b"encrypted-data-long-enough", "v1", NOW),
        )

    def balance(self):
        return self.db.execute("SELECT available_paisa FROM creator_balances WHERE user_id='creator'").fetchone()[0]

    def test_manual_review_and_budget_rules(self):
        self.credit("first", 3000)
        self.assertEqual(self.balance(), 3000)
        with self.assertRaises(sqlite3.IntegrityError):
            self.credit("same-snapshot", 1)
        with self.assertRaisesRegex(sqlite3.IntegrityError, "clip payout cap exceeded"):
            self.credit("too-large", 2001)
        with self.assertRaisesRegex(sqlite3.IntegrityError, "cap is below credited earnings"):
            self.db.execute("UPDATE clips SET approved_cap_paisa=2000 WHERE id='clip'")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "budget is below credited earnings"):
            self.db.execute("UPDATE campaigns SET total_budget_paisa=2000 WHERE id='campaign'")
        self.add_clip("clip2", "https://tiktok.com/@creator/video/2")
        self.db.execute("INSERT INTO view_snapshots(id,clip_id,observed_views,eligible_views,source,"
                        "recorded_by_admin_id,observed_at) VALUES (?,?,?,?,?,?,?)",
                        ("views2", "clip2", 50000, 40000, "manual", "admin", NOW))
        with self.assertRaisesRegex(sqlite3.IntegrityError, "campaign budget exceeded"):
            self.credit("over-budget", 4000, "clip2", "views2")
        self.credit("second", 3000, "clip2", "views2")
        self.assertEqual(self.balance(), 6000)
        with self.assertRaisesRegex(sqlite3.IntegrityError, "immutable"):
            self.db.execute("UPDATE earnings_ledger SET amount_paisa=1 WHERE id='first'")

    def test_creator_and_platform_boundaries(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO clips(id,campaign_id,user_id,social_account_id,platform,posted_url) "
                "VALUES (?,?,?,?,?,?)",
                ("other-clip", "campaign", "other", "social", "tiktok", "https://tiktok.com/other"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO clips(id,campaign_id,user_id,social_account_id,platform,posted_url) "
                "VALUES (?,?,?,?,?,?)",
                ("bad-platform", "campaign", "creator", "social", "youtube", "https://youtube.com/1"),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.add_clip("duplicate", "https://tiktok.com/@creator/video/1")
        self.assertNotIn("internal_notes", [r[1] for r in self.db.execute("PRAGMA table_info(public_campaigns)")])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM public_campaigns").fetchone()[0], 1)

    def test_manual_view_check_schedule(self):
        due = self.db.execute("SELECT next_check_at FROM manual_view_check_queue WHERE clip_id='clip'").fetchone()[0]
        self.assertEqual(due, NOW + 6 * 3600)
        self.db.execute("UPDATE campaigns SET view_check_interval_hours=12 WHERE id='campaign'")
        self.assertEqual(self.db.execute("SELECT next_check_at FROM manual_view_check_queue").fetchone()[0], NOW + 12 * 3600)
        self.db.execute("INSERT INTO view_snapshots(id,clip_id,observed_views,eligible_views,source,recorded_by_admin_id,observed_at) VALUES (?,?,?,?,?,?,?)",
                        ("new-check", "clip", 45000, 35000, "manual", "admin", NOW + 3600))
        self.assertEqual(self.db.execute("SELECT last_snapshot_id,next_check_at FROM manual_view_check_queue").fetchone(),
                         ("new-check", NOW + 13 * 3600))
        self.db.execute("UPDATE campaigns SET status='paused' WHERE id='campaign'")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM manual_view_check_queue").fetchone()[0], 0)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE campaigns SET view_check_interval_hours=0 WHERE id='campaign'")

    def test_manual_payout_reserves_and_releases(self):
        self.credit("first", 3000)
        self.destination()
        self.db.execute("UPDATE payout_destinations SET verified_at=NULL WHERE id='wallet'")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "payout destination is not verified"):
            self.db.execute("INSERT INTO withdrawal_requests(id,user_id,destination_id,amount_paisa) "
                            "VALUES (?,?,?,?)", ("unverified", "creator", "wallet", 1000))
        self.db.execute("UPDATE payout_destinations SET verified_at=? WHERE id='wallet'", (NOW,))
        with self.assertRaisesRegex(sqlite3.IntegrityError, "insufficient available balance"):
            self.db.execute("INSERT INTO withdrawal_requests(id,user_id,destination_id,amount_paisa) "
                            "VALUES (?,?,?,?)", ("too-much", "creator", "wallet", 4000))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM withdrawal_requests").fetchone()[0], 0)
        self.db.execute("INSERT INTO withdrawal_requests(id,user_id,destination_id,amount_paisa) "
                        "VALUES (?,?,?,?)", ("withdrawal", "creator", "wallet", 2000))
        self.assertEqual(self.balance(), 1000)
        with self.assertRaisesRegex(sqlite3.IntegrityError, "immutable"):
            self.db.execute("UPDATE withdrawal_requests SET amount_paisa=1000 WHERE id='withdrawal'")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "invalid withdrawal status transition"):
            self.db.execute("UPDATE withdrawal_requests SET status='paid' WHERE id='withdrawal'")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "release does not match hold"):
            self.db.execute("INSERT INTO earnings_ledger(id,user_id,withdrawal_id,entry_type,"
                            "amount_paisa,idempotency_key) VALUES (?,?,?,?,?,?)",
                            ("early", "creator", "withdrawal", "withdrawal_release", 2000, "early-release"))
        self.db.execute("UPDATE withdrawal_requests SET status='cancelled' WHERE id='withdrawal'")
        self.assertEqual(self.balance(), 3000)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM withdrawal_events WHERE withdrawal_id='withdrawal'")
                         .fetchone()[0], 2)
        self.db.execute("INSERT INTO withdrawal_requests(id,user_id,destination_id,amount_paisa) "
                        "VALUES (?,?,?,?)", ("paid-request", "creator", "wallet", 2000))
        self.db.execute("UPDATE withdrawal_requests SET status='processing' WHERE id='paid-request'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE withdrawal_requests SET status='paid' WHERE id='paid-request'")
        self.db.execute("UPDATE withdrawal_requests SET status='paid', transaction_reference='manual-ref-1',"
                        "processed_at=?,last_actor_user_id='admin' WHERE id='paid-request'", (NOW,))
        self.assertEqual(self.balance(), 1000)
        with self.assertRaisesRegex(sqlite3.IntegrityError, "paid transaction reference is immutable"):
            self.db.execute("UPDATE withdrawal_requests SET transaction_reference='replacement' "
                            "WHERE id='paid-request'")
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])


if __name__ == "__main__":
    unittest.main()

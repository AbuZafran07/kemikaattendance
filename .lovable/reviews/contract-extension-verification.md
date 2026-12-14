# Contract extension verification

Source: PR #8, commit `9afc9988861c1053841893e913a1396794c9f2e2` in AbuZafran07/kemikaattendance. The original `0027_contract_extension.sql` is retained as `contract-extension.source.sql`; its bytes match managed `drizzle/migrations/0024_contract_extension.sql` exactly.

The first application automatically attempted the older pending 0024 vehicle SQL and failed in its embedded rollback test with `ALASAN_WAJIB_TERLAMBAT`; the complete transaction rolled back. Per the migration tool recovery instructions, every statement of that old entry was commented out before the successful contract migration. No existing vehicle database function was replaced by this change. Missing historical vehicle/attendance migrations are outside this request and were not reapplied.

49 tests pass across contract helper, isolated PGlite SQL and vehicle regressions. The contract SQL tests never run against production. Signed-in browser checks at 1280px and 390px verify the Perpanjang action, actual role-protected suggested number, duration shortcut, required-number gate, appointment mode and cancellation. No real contract was saved or PDF uploaded. The generated types include both RPCs. Anonymous execution is denied; authenticated execution is allowed with admin/HR verification in each function.

GitHub PR remains open: UI changes were integrated here without a GitHub merge. Publication is still the user's action.

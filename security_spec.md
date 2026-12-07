# Security Specification — AAST Hospital Inventory Management System (AHIMS)

## 1. Core Data Invariants
1. **Strict RBAC & Active Status**: Every operational read and write requires an authenticated, email-verified user (`request.auth.token.email_verified == true`) with an active document in `/user_profiles/{uid}` (`is_active == true`). Deactivated users lose all access immediately.
2. **Anti-Self-Approval (Segregation of Duties)**:
   - `stock_receipts`: A user cannot approve or reject a receipt where `created_by == request.auth.uid` or `received_by == request.auth.uid`.
   - `inventory_counts`: A user cannot approve or reject a count session where `created_by == request.auth.uid` or `counted_by == request.auth.uid`.
   - `stock_adjustments`: A user cannot approve or reject an adjustment where `created_by == request.auth.uid`.
3. **Immutable Audit & Stock Ledgers**:
   - `stock_movements`, `asset_movements`, `approval_history`, and `audit_logs` are strictly append-only (`allow update, delete: if false;`).
   - `stock_issues` vouchers in `posted` or `partially_issued` status and their `stock_issue_items` lines are immutable (`allow update, delete: if false;`).
   - `inventory_counts` cannot be deleted (`allow delete: if false;`).
4. **No Negative Stock & Non-Zero Constraints**:
   - `inventory_balances` and `inventory_batches` require `available_quantity >= 0`, `reserved_quantity >= 0`, and `quarantined_quantity >= 0`.
   - `stock_receipt_items`, `issue_request_items`, `stock_issue_items`, `stock_return_items` enforce `quantity > 0` and `conversion_factor > 0`.
5. **PII Isolation (`user_profiles`)**:
   - `department_user` can read (`get`/`list`) ONLY their own `/user_profiles/{uid}` document. Only privileged readers (`super_admin`, `warehouse_manager`, `storekeeper`, `approver`, `auditor`) can list all profiles.
   - Only `super_admin` can assign or change `role` or `is_active` (except verified bootstrapped admin email self-registration).
6. **Master Gate Relational Integrity**:
   - Child line collections (`stock_receipt_items`, `issue_request_items`, `stock_issue_items`, `stock_return_items`, `inventory_count_items`, `pdf_import_rows`) verify parent document existence and mutable status via `get()`/`exists()`.
7. **Temporal & ID Hardening**:
   - Document IDs must match `^[a-zA-Z0-9_\-]+$` and length `<= 128`.
   - Server timestamps (`request.time`) are enforced on `created_at` (create) and `updated_at` (update).

## 2. Dirty Dozen Adversarial Payloads
1. **Unauthenticated Write**: Creating `/items/item1` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Admin Email Spoof**: Creating `/user_profiles/uid1` with `role: "super_admin"` when `token.email == "haa335253@gmail.com"` but `token.email_verified == false` -> `PERMISSION_DENIED`.
3. **Self-Assigned Privilege Escalation**: `department_user` updating `/user_profiles/{ownUid}` with `{ role: "super_admin" }` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field Injection**: Creating `/suppliers/sup1` with `{ ..., isVerified: true }` -> `PERMISSION_DENIED` (blocked by `keys().hasOnly(...)`).
5. **Self-Approval Bypass**: Creator (`uidA`) updating `/stock_receipts/rc1` from `pending_approval` to `approved` -> `PERMISSION_DENIED`.
6. **Mutating Posted Stock Issue**: Updating `/stock_issues/iss1` (`status: "posted"`) to modify `recipient_name` or `status` -> `PERMISSION_DENIED`.
7. **Ledger Tampering**: Updating or deleting `/stock_movements/mov1` or `/audit_logs/log1` -> `PERMISSION_DENIED`.
8. **Negative Inventory Balance**: Updating `/inventory_balances/wh__item` with `{ available_quantity: -5 }` -> `PERMISSION_DENIED`.
9. **ID Poisoning**: Creating `/items/` with a 300-character ID or invalid characters (`../hack`) -> `PERMISSION_DENIED`.
10. **Blanket User PII Scrape**: `department_user` calling `list` on `/user_profiles` without `where("id", "==", ownUid)` -> `PERMISSION_DENIED`.
11. **Client Timestamp Forgery**: Creating `/items/item1` with a backdated `created_at` != `request.time` -> `PERMISSION_DENIED`.
12. **Orphaned Line Item Injection**: Creating `/stock_issue_items/line1` referencing a posted or non-existent `stock_issues` parent -> `PERMISSION_DENIED`.

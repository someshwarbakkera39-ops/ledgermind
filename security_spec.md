# LedgerMind Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Verified Authentication Gate**: No user may read or write any document unless `request.auth != null` AND `request.auth.token.email_verified == true`.
2. **Strict Per-User Isolation (PII & Financial Data)**: A user may only access `/users/{uid}` and its subcollections (`invoices`, `memories`, `decisions`, `chats`, `messages`) when `request.auth.uid == uid`. Blanket `list` on `/users` is forbidden.
3. **Master Gate Sync**: Subcollections under `/users/{uid}/...` require `exists(/databases/$(database)/documents/users/$(uid))`, and messages under `/users/{uid}/chats/{chatId}/messages/{messageId}` require the parent chat document to exist (`exists(.../chats/$(chatId))`).
4. **Immutable Ownership & Timestamps**: `uid` and `createdAt` cannot change after creation; `createdAt == request.time` on create and `updatedAt == request.time` on create/update.
5. **Strict Key & Size Boundaries**: Every write enforces `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, enum allowlists, and `maxLength` size caps matching `firebase-blueprint.json`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Read**: Read `/users/userA/chats/c1` with `auth = null` -> `PERMISSION_DENIED`.
2. **Unverified Email Login**: Write `/users/userA` with `auth = { uid: 'userA', token: { email_verified: false } }` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Read (PII Leak)**: Read `/users/userB` as `userA` (`email_verified: true`) -> `PERMISSION_DENIED`.
4. **Cross-Tenant Write (Identity Spoofing)**: Create `/users/userB/invoices/inv1` as `userA` -> `PERMISSION_DENIED`.
5. **Payload UID Spoofing**: Create `/users/userA/chats/c1` with `{ uid: 'userB', ... }` as `userA` -> `PERMISSION_DENIED`.
6. **Shadow / Ghost Field Injection**: Create `/users/userA` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
7. **Orphaned Message Write**: Create `/users/userA/chats/missingChat/messages/m1` when parent chat does not exist -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Create `/users/userA/chats/${'a'.repeat(200)}` -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: Create `/users/userA/chats/c1` with `createdAt` not equal to server `request.time` -> `PERMISSION_DENIED`.
10. **Immutable Field Tampering**: Update `createdAt` or `uid` on `/users/userA/invoices/inv1` -> `PERMISSION_DENIED`.
11. **Terminal Status Bypass**: Update `/users/userA/invoices/inv1` from `'paid'` or `'rejected'` -> `PERMISSION_DENIED`.
12. **Blanket List Query Scraping**: List `/users` or `/users/userB/chats` as `userA` -> `PERMISSION_DENIED`.

# Hi.PDF Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity Ownership**: Every document in `/users/{userId}`, `/users/{userId}/private/registration`, and `/users/{userId}/activities/{activityId}` must belong exclusively to the authenticated, email-verified user whose `request.auth.uid == userId` and `data.userId == request.auth.uid`.
2. **Master Gate Relational Integrity**: Both `/users/{userId}/private/registration` and `/users/{userId}/activities/{activityId}` cannot be read (by single-doc `get`), created, updated, or deleted unless the parent `/users/{userId}` document exists in Firestore.
3. **PII Isolation (Split Collection)**: Registration PII (`firstName`, `lastName`, `email`) lives exclusively in `/users/{userId}/private/registration` with `allow list: if false` and `allow get: if isOwner(userId)` (no blanket reads).
4. **Immutable Ownership & Creation Time**: `userId` and `createdAt` can never change after document creation.
5. **Server-Side Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must strictly equal `request.time`.
6. **Bounded Volumetric Limits & Strict Keys**: Every string has explicit `.size()` and pattern bounds matching `firebase-blueprint.json` (`firstName`/`lastName` <= 80, `email` <= 180 + email regex, `fileName` <= 180, `actionLabel` <= 120).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Registration Create**: `request.auth == null` attempting `create` on `/users/userA/private/registration`.
2. **Unverified Email Registration Create**: `request.auth.token.email_verified == false` attempting `create` on `/users/userA/private/registration`.
3. **Cross-User Spoofed Owner on Registration**: User `userB` creating `/users/userA/private/registration` or `/users/userB/private/registration` with `{ userId: 'userA', ... }`.
4. **Shadow Field Injection on Registration**: Valid user creating `/users/userA/private/registration` with extra field `isAdmin: true`.
5. **Client-Forged Timestamp on Registration**: Valid user creating `/users/userA/private/registration` with hardcoded `createdAt` instead of `serverTimestamp()`.
6. **Invalid Email Format on Registration**: Valid user submitting `email: 'not-an-email'` to `/users/userA/private/registration`.
7. **Oversized Name Field (DoS Guard)**: Valid user submitting `firstName` longer than 80 characters.
8. **Invalid Document ID in Private Subcollection**: Valid user writing to `/users/userA/private/arbitraryDocId` instead of `registration`.
9. **Orphaned Registration Without Parent Profile (Master Gate)**: Valid user creating `/users/userNoProfile/private/registration` before `/users/userNoProfile` exists.
10. **Immutable `createdAt` Mutation on Registration Update**: Valid user updating `/users/userA/private/registration` while modifying `createdAt` or `userId`.
11. **Oversized `fileName` in Activity**: Creating an activity with `fileName` of length `> 180`.
12. **Cross-User Private Registration Read or Activity List**: User `userB` attempting `get` on `/users/userA/private/registration` or `list` on `/users/userA/activities`.

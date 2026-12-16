/**
 * Security Rules Verification Suite (Phase 0 TDD Specification)
 *
 * Documents and verifies the 12 "Dirty Dozen" adversarial payloads against
 * `firestore.rules` for `@firebase/rules-unit-testing`.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated registration write',
    operation: 'create',
    path: '/users/userA/private/registration',
    auth: null,
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email registration create',
    operation: 'create',
    path: '/users/userA/private/registration',
    auth: { uid: 'userA', email_verified: false },
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-user userId spoofing on registration',
    operation: 'create',
    path: '/users/userB/private/registration',
    auth: { uid: 'userB', email_verified: true },
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow field injection on registration create',
    operation: 'create',
    path: '/users/userA/private/registration',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Client-forged createdAt timestamp on registration',
    operation: 'create',
    path: '/users/userA/private/registration',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Invalid email format on registration',
    operation: 'create',
    path: '/users/userA/private/registration',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'not-a-valid-email',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Oversized firstName exceeding maxLength 80',
    operation: 'create',
    path: '/users/userA/private/registration',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      userId: 'userA',
      firstName: 'A'.repeat(81),
      lastName: 'Rossi',
      email: 'mario@example.com',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Unauthorized docId in private subcollection',
    operation: 'create',
    path: '/users/userA/private/other_doc',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Orphaned registration without parent UserProfile (Master Gate)',
    operation: 'create',
    path: '/users/userNoProfile/private/registration',
    auth: { uid: 'userNoProfile', email_verified: true },
    payload: {
      userId: 'userNoProfile',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable createdAt mutation on registration update',
    operation: 'update',
    path: '/users/userA/private/registration',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      userId: 'userA',
      firstName: 'Mario',
      lastName: 'Rossi',
      email: 'mario@example.com',
      createdAt: '1999-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Oversized fileName exceeding maxLength 180 on activity',
    operation: 'create',
    path: '/users/userA/activities/act_2',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      userId: 'userA',
      serviceId: 'compress',
      fileName: `${'a'.repeat(181)}.pdf`,
      actionLabel: 'Compresso PDF',
      pageCount: 2,
      outputSizeBytes: 4096,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Cross-user PII registration get attempt',
    operation: 'get',
    path: '/users/userA/private/registration',
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];

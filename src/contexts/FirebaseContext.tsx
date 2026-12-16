import {
  type User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { auth, db, googleProvider } from '../firebase';
import {
  deleteActivityFile,
  getActivityFile,
  listAvailableActivityFileIds,
  saveActivityFile,
} from '../utils/activityFileStore';
import { OperationType, handleFirestoreError } from '../utils/firestoreErrors';
import { triggerFileDownload } from '../utils/suiteTools';
import {
  MAX_PHONE_NUMBER_LENGTH,
  MIN_PHONE_NUMBER_LENGTH,
  PHONE_NUMBER_PATTERN,
  normalizeWhatsAppPhone,
} from '../utils/whatsappShare';
import type { SuiteServiceId } from '../components/ServiceHubLanding';
import { type ThemeMode, useTheme } from './ThemeContext';

// Validation constants synchronized verbatim with firebase-blueprint.json
export const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_FIRST_NAME_LENGTH = 80;
export const MAX_LAST_NAME_LENGTH = 80;
export const MAX_EMAIL_LENGTH = 180;
export { PHONE_NUMBER_PATTERN, MIN_PHONE_NUMBER_LENGTH, MAX_PHONE_NUMBER_LENGTH };
const VALID_SERVICES: readonly SuiteServiceId[] = [
  'edit',
  'merge',
  'compress',
  'convert',
  'security',
];
const MAX_FILE_NAME_LENGTH = 180;
const MAX_ACTION_LABEL_LENGTH = 120;
const MAX_PAGE_COUNT = 20000;
const MAX_OUTPUT_SIZE_BYTES = 2147483647;

export interface UserProfileDoc {
  userId: string;
  theme: ThemeMode;
  showTextFrames: boolean;
}

export interface UserRegistrationDoc {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
}

export interface PdfActivityDoc {
  id: string;
  userId: string;
  serviceId: SuiteServiceId;
  fileName: string;
  actionLabel: string;
  pageCount: number;
  outputSizeBytes: number;
  createdAtMs: number;
}

export interface RecordActivityInput {
  serviceId: SuiteServiceId;
  fileName: string;
  actionLabel: string;
  pageCount: number;
  outputSizeBytes: number;
  fileBlob?: Blob;
}

export interface SubmitRegistrationInput {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
}

export interface QuickAccessSession {
  userId: string;
  firstName: string;
  phoneNumber: string;
}

export interface SubmitQuickAccessInput {
  firstName: string;
  phoneNumber: string;
}

const QUICK_ACCESS_STORAGE_KEY = 'hipdf_quick_access_session_v1';
const LOCAL_ACTIVITIES_STORAGE_PREFIX = 'hipdf_local_activities_v1:';

function readStoredQuickAccess(): QuickAccessSession | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(QUICK_ACCESS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<QuickAccessSession>;
    if (typeof parsed.firstName !== 'string' || !parsed.firstName.trim()) {
      return null;
    }
    const userId =
      typeof parsed.userId === 'string' && parsed.userId.trim()
        ? parsed.userId.trim()
        : 'qa_default';
    const phoneNumber = typeof parsed.phoneNumber === 'string' ? parsed.phoneNumber.trim() : '';
    return {
      userId,
      firstName: parsed.firstName.trim().slice(0, MAX_FIRST_NAME_LENGTH),
      phoneNumber: phoneNumber.slice(0, MAX_PHONE_NUMBER_LENGTH),
    };
  } catch {
    return null;
  }
}

function writeStoredQuickAccess(session: QuickAccessSession | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!session) {
      window.localStorage.removeItem(QUICK_ACCESS_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(QUICK_ACCESS_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage failures in strict private browsing modes
  }
}

function readLocalActivities(localUserId: string): PdfActivityDoc[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage || !localUserId) return [];
    const raw = window.localStorage.getItem(`${LOCAL_ACTIVITIES_STORAGE_PREFIX}${localUserId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is PdfActivityDoc => Boolean(item && typeof item === 'object'))
      .map((d) => ({
        id: typeof d.id === 'string' ? d.id : createSafeActivityId(),
        userId: typeof d.userId === 'string' ? d.userId : localUserId,
        serviceId: VALID_SERVICES.includes(d.serviceId) ? d.serviceId : 'edit',
        fileName: typeof d.fileName === 'string' ? d.fileName : 'documento.pdf',
        actionLabel: typeof d.actionLabel === 'string' ? d.actionLabel : 'Operazione PDF',
        pageCount: typeof d.pageCount === 'number' ? d.pageCount : 1,
        outputSizeBytes: typeof d.outputSizeBytes === 'number' ? d.outputSizeBytes : 0,
        createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : Date.now(),
      }))
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 20);
  } catch {
    return [];
  }
}

function writeLocalActivities(localUserId: string, list: PdfActivityDoc[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage || !localUserId) return;
    window.localStorage.setItem(
      `${LOCAL_ACTIVITIES_STORAGE_PREFIX}${localUserId}`,
      JSON.stringify(list.slice(0, 20))
    );
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function resolveQuickAccessPhone(rawPhone: string): { valid: boolean; formatted: string } {
  const normalized = normalizeWhatsAppPhone(rawPhone);
  if (normalized.valid) {
    return { valid: true, formatted: normalized.e164 };
  }
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 6) {
    return { valid: false, formatted: '' };
  }
  const trimmed = rawPhone.trim().slice(0, MAX_PHONE_NUMBER_LENGTH);
  if (trimmed.startsWith('+')) {
    return { valid: true, formatted: `+${digits}`.slice(0, MAX_PHONE_NUMBER_LENGTH) };
  }
  return { valid: true, formatted: `+39${digits.replace(/^0+/, '') || digits}`.slice(0, MAX_PHONE_NUMBER_LENGTH) };
}

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  profile: UserProfileDoc | null;
  registration: UserRegistrationDoc | null;
  registrationChecked: boolean;
  quickAccess: QuickAccessSession | null;
  activities: PdfActivityDoc[];
  downloadableActivityIds: Set<string>;
  signInWithGoogle: () => Promise<void>;
  submitQuickAccess: (input: SubmitQuickAccessInput) => QuickAccessSession;
  submitRegistration: (input: SubmitRegistrationInput) => Promise<void>;
  updateRegistrationPhone: (phoneNumber: string) => Promise<string>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
  updateShowTextFramesPreference: (showTextFrames: boolean) => Promise<void>;
  recordActivity: (input: RecordActivityInput) => Promise<void>;
  downloadActivityFile: (activity: PdfActivityDoc) => Promise<boolean>;
  deleteActivity: (activityId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function sanitizeBoundedText(raw: string, fallback: string, maxLen: number): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return fallback.slice(0, maxLen);
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function clampSafeInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function createSafeActivityId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `act_${Date.now()}_${rand}`;
}

function mapAuthErrorToItalian(error: unknown): string | null {
  const code = (error as { code?: string })?.code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return null;
  }
  if (code === 'auth/popup-blocked') {
    return 'Il browser ha bloccato la finestra di accesso Google.';
  }
  return 'Accesso con Google non riuscito. Riprova tra poco.';
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { theme, setTheme } = useTheme();
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [registration, setRegistration] = useState<UserRegistrationDoc | null>(null);
  const [registrationChecked, setRegistrationChecked] = useState(false);
  const [quickAccess, setQuickAccess] = useState<QuickAccessSession | null>(() =>
    readStoredQuickAccess()
  );
  const [activities, setActivities] = useState<PdfActivityDoc[]>(() => {
    const initialQa = readStoredQuickAccess();
    return initialQa ? readLocalActivities(initialQa.userId) : [];
  });
  const [downloadableActivityIds, setDownloadableActivityIds] = useState<Set<string>>(
    () => new Set()
  );

  const profileRef = useRef<UserProfileDoc | null>(null);
  profileRef.current = profile;
  const quickAccessRef = useRef<QuickAccessSession | null>(quickAccess);
  quickAccessRef.current = quickAccess;
  const initialCloudThemeAppliedRef = useRef(false);
  const creatingProfileRef = useRef(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        setRegistration(null);
        setRegistrationChecked(true);
        const currentQa = quickAccessRef.current;
        if (currentQa) {
          setActivities(readLocalActivities(currentQa.userId));
          void listAvailableActivityFileIds(currentQa.userId).then((ids) => {
            setDownloadableActivityIds(ids);
          });
        } else {
          setActivities([]);
          setDownloadableActivityIds(new Set());
        }
        initialCloudThemeAppliedRef.current = false;
        creatingProfileRef.current = false;
      } else {
        setRegistrationChecked(false);
      }
    });
    return unsubscribe;
  }, []);

  // Hydrate downloadable IndexedDB file IDs for quickAccess local sessions
  useEffect(() => {
    if (user || !quickAccess) return;
    setActivities(readLocalActivities(quickAccess.userId));
    void listAvailableActivityFileIds(quickAccess.userId).then((ids) => {
      setDownloadableActivityIds(ids);
    });
  }, [user, quickAccess]);

  const ensureUserProfileExists = useCallback(async (currentUser: User): Promise<void> => {
    if (!VALID_ID_REGEX.test(currentUser.uid)) return;
    if (profileRef.current || creatingProfileRef.current) return;
    creatingProfileRef.current = true;
    const userPath = `users/${currentUser.uid}`;
    const userDocRef = doc(db, 'users', currentUser.uid);
    try {
      const existingSnap = await getDoc(userDocRef);
      if (!existingSnap.exists()) {
        await setDoc(userDocRef, {
          userId: currentUser.uid,
          theme: themeRef.current === 'dark' ? 'dark' : 'light',
          showTextFrames: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    } finally {
      creatingProfileRef.current = false;
    }
  }, []);

  // 1. Subscribe to UserProfile (/users/{uid})
  useEffect(() => {
    if (!authReady || !user) return;
    if (!VALID_ID_REGEX.test(user.uid)) return;

    const userPath = `users/${user.uid}`;
    const userDocRef = doc(db, 'users', user.uid);

    const unsubProfile = onSnapshot(
      userDocRef,
      (snap) => {
        if (!snap.exists()) {
          void ensureUserProfileExists(user).catch((err) => {
            console.error('Errore creazione profilo utente:', err);
          });
          return;
        }
        const data = snap.data();
        const cloudTheme: ThemeMode = data.theme === 'dark' ? 'dark' : 'light';
        const nextProfile: UserProfileDoc = {
          userId: typeof data.userId === 'string' ? data.userId : user.uid,
          theme: cloudTheme,
          showTextFrames: typeof data.showTextFrames === 'boolean' ? data.showTextFrames : true,
        };
        setProfile(nextProfile);

        if (!initialCloudThemeAppliedRef.current) {
          initialCloudThemeAppliedRef.current = true;
          if (cloudTheme !== themeRef.current) {
            setTheme(cloudTheme);
          }
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, userPath);
      }
    );

    const activitiesPath = `users/${user.uid}/activities`;
    const activitiesQuery = query(
      collection(db, 'users', user.uid, 'activities'),
      where('userId', '==', user.uid),
      limit(200)
    );

    const unsubActivities = onSnapshot(
      activitiesQuery,
      (snapshot) => {
        const list: PdfActivityDoc[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          const serviceId: SuiteServiceId = VALID_SERVICES.includes(d.serviceId)
            ? d.serviceId
            : 'edit';
          const createdAtMs =
            d.createdAt instanceof Timestamp ? d.createdAt.toMillis() : Date.now();
          list.push({
            id: docSnap.id,
            userId: typeof d.userId === 'string' ? d.userId : user.uid,
            serviceId,
            fileName: typeof d.fileName === 'string' ? d.fileName : 'documento.pdf',
            actionLabel: typeof d.actionLabel === 'string' ? d.actionLabel : 'Operazione PDF',
            pageCount: typeof d.pageCount === 'number' ? d.pageCount : 1,
            outputSizeBytes: typeof d.outputSizeBytes === 'number' ? d.outputSizeBytes : 0,
            createdAtMs,
          });
        });
        list.sort((a, b) => b.createdAtMs - a.createdAtMs);
        setActivities(list.slice(0, 20));
        void listAvailableActivityFileIds(user.uid).then((ids) => {
          setDownloadableActivityIds(ids);
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, activitiesPath);
      }
    );

    void listAvailableActivityFileIds(user.uid).then((ids) => {
      setDownloadableActivityIds(ids);
    });

    return () => {
      unsubProfile();
      unsubActivities();
    };
  }, [authReady, user, ensureUserProfileExists, setTheme]);

  // 2. Subscribe to private registration doc only after parent UserProfile exists (Master Gate)
  useEffect(() => {
    if (!authReady || !user || !profile) return;
    if (!VALID_ID_REGEX.test(user.uid)) return;

    const regPath = `users/${user.uid}/private/registration`;
    const regRef = doc(db, 'users', user.uid, 'private', 'registration');

    const unsubReg = onSnapshot(
      regRef,
      (snap) => {
        if (!snap.exists()) {
          setRegistration(null);
          setRegistrationChecked(true);
          return;
        }
        const d = snap.data();
        setRegistration({
          userId: typeof d.userId === 'string' ? d.userId : user.uid,
          firstName: typeof d.firstName === 'string' ? d.firstName : '',
          lastName: typeof d.lastName === 'string' ? d.lastName : '',
          email: typeof d.email === 'string' ? d.email : '',
          phoneNumber: typeof d.phoneNumber === 'string' ? d.phoneNumber : '',
        });
        setRegistrationChecked(true);
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, regPath);
      }
    );

    return () => {
      unsubReg();
    };
  }, [authReady, user, profile]);

  // Sync local theme toggles to Firestore when signed in & profile exists
  useEffect(() => {
    if (!authReady || !user || !profileRef.current) return;
    if (!initialCloudThemeAppliedRef.current) return;
    if (profileRef.current.theme === theme) return;

    const userPath = `users/${user.uid}`;
    const safeTheme: ThemeMode = theme === 'dark' ? 'dark' : 'light';
    void updateDoc(doc(db, 'users', user.uid), {
      theme: safeTheme,
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      handleFirestoreError(error, OperationType.UPDATE, userPath);
    });
  }, [theme, authReady, user]);

  const signInWithGoogle = useCallback(async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      setAuthError(mapAuthErrorToItalian(error));
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const submitQuickAccess = useCallback((input: SubmitQuickAccessInput): QuickAccessSession => {
    const cleanFirst = input.firstName
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, MAX_FIRST_NAME_LENGTH);
    if (cleanFirst.length < 1) {
      throw new Error('Inserisci il tuo nome.');
    }

    const phoneResolution = resolveQuickAccessPhone(input.phoneNumber);
    if (!phoneResolution.valid) {
      throw new Error('Inserisci un numero di telefono valido (es. +39 340 123 4567).');
    }

    const digitsKey = phoneResolution.formatted.replace(/\D/g, '');
    const localUserId = digitsKey ? `qa_${digitsKey}` : 'qa_default';
    const nextSession: QuickAccessSession = {
      userId: localUserId,
      firstName: cleanFirst,
      phoneNumber: phoneResolution.formatted,
    };

    writeStoredQuickAccess(nextSession);
    quickAccessRef.current = nextSession;
    setQuickAccess(nextSession);

    if (!auth.currentUser) {
      const localList = readLocalActivities(localUserId);
      setActivities(localList);
      void listAvailableActivityFileIds(localUserId).then((ids) => {
        setDownloadableActivityIds(ids);
      });
    }

    return nextSession;
  }, []);

  const submitRegistration = useCallback(
    async (input: SubmitRegistrationInput) => {
      const cleanFirst = input.firstName.trim().replace(/\s+/g, ' ').slice(0, MAX_FIRST_NAME_LENGTH);
      const cleanLast = input.lastName.trim().replace(/\s+/g, ' ').slice(0, MAX_LAST_NAME_LENGTH);
      const cleanEmail = input.email.trim().toLowerCase().slice(0, MAX_EMAIL_LENGTH);
      const normalizedPhone = normalizeWhatsAppPhone(input.phoneNumber);

      if (cleanFirst.length < 1) {
        throw new Error('Inserisci il tuo nome.');
      }
      if (cleanLast.length < 1) {
        throw new Error('Inserisci il tuo cognome.');
      }
      if (cleanEmail.length < 5 || !EMAIL_PATTERN.test(cleanEmail)) {
        throw new Error('Inserisci un indirizzo email valido.');
      }
      if (!normalizedPhone.valid) {
        throw new Error(
          'Inserisci un numero di telefono cellulare valido con prefisso (es. +39 340 123 4567).'
        );
      }

      setIsSigningIn(true);
      setAuthError(null);

      let activeUser = auth.currentUser;
      try {
        if (!activeUser) {
          const cred = await signInWithPopup(auth, googleProvider);
          activeUser = cred.user;
        }
      } catch (error) {
        const msg = mapAuthErrorToItalian(error);
        setAuthError(msg);
        setIsSigningIn(false);
        if (msg) throw new Error(msg);
        return;
      }

      try {
        if (!activeUser || !VALID_ID_REGEX.test(activeUser.uid)) {
          throw new Error('Sessione utente non valida.');
        }

        await ensureUserProfileExists(activeUser);

        const regPath = `users/${activeUser.uid}/private/registration`;
        const regRef = doc(db, 'users', activeUser.uid, 'private', 'registration');

        try {
          const existingReg = await getDoc(regRef);
          if (!existingReg.exists()) {
            await setDoc(regRef, {
              userId: activeUser.uid,
              firstName: cleanFirst,
              lastName: cleanLast,
              email: cleanEmail,
              phoneNumber: normalizedPhone.e164,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(regRef, {
              firstName: cleanFirst,
              lastName: cleanLast,
              email: cleanEmail,
              phoneNumber: normalizedPhone.e164,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, regPath);
        }

        setRegistration({
          userId: activeUser.uid,
          firstName: cleanFirst,
          lastName: cleanLast,
          email: cleanEmail,
          phoneNumber: normalizedPhone.e164,
        });
        setRegistrationChecked(true);
      } finally {
        setIsSigningIn(false);
      }
    },
    [ensureUserProfileExists]
  );

  const updateRegistrationPhone = useCallback(
    async (rawPhone: string): Promise<string> => {
      const normalized = normalizeWhatsAppPhone(rawPhone);
      if (!normalized.valid) {
        throw new Error(
          'Inserisci un numero WhatsApp valido (es. +39 340 123 4567).'
        );
      }

      if (quickAccessRef.current) {
        const updatedQa: QuickAccessSession = {
          ...quickAccessRef.current,
          phoneNumber: normalized.e164,
        };
        writeStoredQuickAccess(updatedQa);
        quickAccessRef.current = updatedQa;
        setQuickAccess(updatedQa);
      }

      if (authReady && user && VALID_ID_REGEX.test(user.uid) && registration) {
        await ensureUserProfileExists(user);
        const regPath = `users/${user.uid}/private/registration`;
        const regRef = doc(db, 'users', user.uid, 'private', 'registration');
        try {
          await updateDoc(regRef, {
            phoneNumber: normalized.e164,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, regPath);
        }

        setRegistration((prev) =>
          prev
            ? {
                ...prev,
                phoneNumber: normalized.e164,
              }
            : prev
        );
      }

      return normalized.e164;
    },
    [authReady, user, registration, ensureUserProfileExists]
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    writeStoredQuickAccess(null);
    quickAccessRef.current = null;
    setQuickAccess(null);
    if (auth.currentUser) {
      await signOut(auth);
    } else {
      setActivities([]);
      setDownloadableActivityIds(new Set());
    }
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const updateShowTextFramesPreference = useCallback(
    async (showTextFrames: boolean) => {
      if (!authReady || !user || !profileRef.current) return;
      if (profileRef.current.showTextFrames === showTextFrames) return;
      const userPath = `users/${user.uid}`;
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          showTextFrames: Boolean(showTextFrames),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [authReady, user]
  );

  const recordActivity = useCallback(
    async (input: RecordActivityInput) => {
      const safeServiceId: SuiteServiceId = VALID_SERVICES.includes(input.serviceId)
        ? input.serviceId
        : 'edit';
      const safeFileName = sanitizeBoundedText(
        input.fileName,
        'documento.pdf',
        MAX_FILE_NAME_LENGTH
      );
      const safeActionLabel = sanitizeBoundedText(
        input.actionLabel,
        'Operazione PDF completata',
        MAX_ACTION_LABEL_LENGTH
      );
      const safePageCount = clampSafeInt(input.pageCount, 0, MAX_PAGE_COUNT);
      const safeOutputSize = clampSafeInt(input.outputSizeBytes, 0, MAX_OUTPUT_SIZE_BYTES);
      const activityId = createSafeActivityId();

      if (authReady && user && VALID_ID_REGEX.test(user.uid)) {
        if (!profileRef.current) {
          await ensureUserProfileExists(user);
        }
        if (!VALID_ID_REGEX.test(activityId)) return;

        const activityPath = `users/${user.uid}/activities/${activityId}`;
        try {
          await setDoc(doc(db, 'users', user.uid, 'activities', activityId), {
            userId: user.uid,
            serviceId: safeServiceId,
            fileName: safeFileName,
            actionLabel: safeActionLabel,
            pageCount: safePageCount,
            outputSizeBytes: safeOutputSize,
            createdAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, activityPath);
        }

        if (input.fileBlob) {
          const stored = await saveActivityFile({
            activityId,
            userId: user.uid,
            fileName: safeFileName,
            blob: input.fileBlob,
          });
          if (stored) {
            const ids = await listAvailableActivityFileIds(user.uid);
            setDownloadableActivityIds(ids);
          }
        }
        return;
      }

      const qa = quickAccessRef.current;
      if (!qa) return;

      const nextDoc: PdfActivityDoc = {
        id: activityId,
        userId: qa.userId,
        serviceId: safeServiceId,
        fileName: safeFileName,
        actionLabel: safeActionLabel,
        pageCount: safePageCount,
        outputSizeBytes: safeOutputSize,
        createdAtMs: Date.now(),
      };

      setActivities((prev) => {
        const nextList = [nextDoc, ...prev.filter((item) => item.id !== activityId)].slice(0, 20);
        writeLocalActivities(qa.userId, nextList);
        return nextList;
      });

      if (input.fileBlob) {
        const stored = await saveActivityFile({
          activityId,
          userId: qa.userId,
          fileName: safeFileName,
          blob: input.fileBlob,
        });
        if (stored) {
          const ids = await listAvailableActivityFileIds(qa.userId);
          setDownloadableActivityIds(ids);
        }
      }
    },
    [authReady, user, ensureUserProfileExists]
  );

  const downloadActivityFile = useCallback(
    async (activity: PdfActivityDoc): Promise<boolean> => {
      const ownerId = user?.uid || quickAccessRef.current?.userId;
      if (!ownerId) return false;
      const stored = await getActivityFile(activity.id, ownerId);
      if (!stored) {
        const ids = await listAvailableActivityFileIds(ownerId);
        setDownloadableActivityIds(ids);
        return false;
      }
      triggerFileDownload(stored.blob, activity.fileName || stored.fileName);
      return true;
    },
    [user]
  );

  const deleteActivity = useCallback(
    async (activityId: string) => {
      if (authReady && user && VALID_ID_REGEX.test(user.uid) && VALID_ID_REGEX.test(activityId)) {
        const activityPath = `users/${user.uid}/activities/${activityId}`;
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'activities', activityId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, activityPath);
        }
      } else if (quickAccessRef.current) {
        const qaUserId = quickAccessRef.current.userId;
        setActivities((prev) => {
          const nextList = prev.filter((item) => item.id !== activityId);
          writeLocalActivities(qaUserId, nextList);
          return nextList;
        });
      } else {
        return;
      }

      await deleteActivityFile(activityId);
      setDownloadableActivityIds((prev) => {
        if (!prev.has(activityId)) return prev;
        const next = new Set(prev);
        next.delete(activityId);
        return next;
      });
    },
    [authReady, user]
  );

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        isSigningIn,
        authError,
        profile,
        registration,
        registrationChecked,
        quickAccess,
        activities,
        downloadableActivityIds,
        signInWithGoogle,
        submitQuickAccess,
        submitRegistration,
        updateRegistrationPhone,
        signOutUser,
        clearAuthError,
        updateShowTextFramesPreference,
        recordActivity,
        downloadActivityFile,
        deleteActivity,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase deve essere usato dentro FirebaseProvider');
  }
  return ctx;
}

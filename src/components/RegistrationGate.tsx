import { ArrowRight, Phone, ShieldCheck, User as UserIcon } from 'lucide-react';
import React, { useState } from 'react';
import {
  MAX_FIRST_NAME_LENGTH,
  MAX_PHONE_NUMBER_LENGTH,
  useFirebase,
} from '../contexts/FirebaseContext';
import { HiPdfLogoIcon } from './ServiceIcons';
import { ThemeToggleButton } from './ThemeToggleButton';

export const RegistrationGate: React.FC = () => {
  const { submitQuickAccess } = useFirebase();

  const [firstName, setFirstName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanFirst = firstName.trim().replace(/\s+/g, ' ');
    const phoneDigits = phoneNumber.replace(/\D/g, '');

    if (!cleanFirst || cleanFirst.length > MAX_FIRST_NAME_LENGTH) {
      setFormError('Inserisci il tuo nome (massimo 80 caratteri).');
      return;
    }
    if (phoneDigits.length < 6) {
      setFormError('Inserisci un numero di telefono valido (es. +39 340 123 4567).');
      return;
    }

    try {
      submitQuickAccess({
        firstName: cleanFirst,
        phoneNumber,
      });
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Impossibile accedere in questo momento. Riprova.'
      );
    }
  };

  return (
    <div className="app-ambient-bg flex min-h-[100dvh] flex-col items-center justify-center px-4 py-8 text-slate-900 transition-colors duration-150 dark:text-slate-100 sm:px-6">
      {/* Brand header with ThemeToggleButton right next to the logo */}
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="inline-flex items-center gap-2.5 sm:gap-3">
          <HiPdfLogoIcon className="h-13 w-13 shrink-0 drop-shadow-[0_6px_14px_rgba(29,78,216,0.24)] sm:h-14 sm:w-14" />
          <span className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-[28px]">
            Hi.PDF
          </span>
          <ThemeToggleButton className="ml-1" />
        </div>
      </div>

      {/* Fast Access Card */}
      <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_14px_38px_-14px_rgba(15,23,42,0.14)] dark:border-slate-700/90 dark:bg-slate-800 dark:shadow-[0_20px_48px_-14px_rgba(0,0,0,0.65)] sm:p-7">
        <div className="mb-5 text-center">
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
            Accedi a Hi.PDF
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Inserisci nome e numero di telefono per iniziare subito.
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="reg-first-name"
              className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300"
            >
              NOME
            </label>
            <div className="relative">
              <UserIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                id="reg-first-name"
                name="firstName"
                type="text"
                autoComplete="given-name"
                required
                maxLength={MAX_FIRST_NAME_LENGTH}
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Mario"
                className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="reg-phone"
              className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300"
            >
              NUMERO DI TELEFONO (WHATSAPP)
            </label>
            <div className="relative">
              <Phone className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                id="reg-phone"
                name="phoneNumber"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                maxLength={MAX_PHONE_NUMBER_LENGTH}
                value={phoneNumber}
                onChange={(e) => {
                  setPhoneNumber(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="+39 340 123 4567"
                className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Serve per inviarti con un clic i PDF modificati direttamente sul tuo WhatsApp.
            </p>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
            >
              {formError}
            </div>
          )}

          <button
            type="submit"
            className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 hover:shadow-[0_4px_12px_-2px_rgba(29,78,216,0.34),inset_0_1px_0_rgba(255,255,255,0.22)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-800"
          >
            <span>ACCEDI ALL’APP</span>
            <ArrowRight className="h-4 w-4 shrink-0" />
          </button>
        </form>

        <div className="mt-4 border-t border-slate-100 pt-4 text-center dark:border-slate-700/80">
          <p className="inline-flex items-center justify-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>I tuoi PDF restano elaborati in locale sul tuo dispositivo.</span>
          </p>
        </div>
      </div>
    </div>
  );
};

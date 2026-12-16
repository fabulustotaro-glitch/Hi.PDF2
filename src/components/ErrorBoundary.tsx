import { AlertTriangle, RotateCw } from 'lucide-react';
import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

function parseFriendlyErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed && typeof parsed.error === 'string') {
      if (parsed.error.toLowerCase().includes('permission')) {
        return 'Permessi insufficienti per completare l’operazione sul cloud. Verifica l’accesso con il tuo account Google e riprova.';
      }
      return parsed.error;
    }
  } catch {
    // Non-JSON error message
  }
  return raw || 'Si è verificato un errore imprevisto nell’applicazione.';
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: parseFriendlyErrorMessage(error?.message ?? ''),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Applicazione Hi.PDF ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[100dvh] items-center justify-center bg-[#F6F8FB] p-6 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xl dark:border-slate-700 dark:bg-slate-800">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="font-display text-lg font-bold tracking-tight">
              Errore temporaneo
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300 sm:text-sm">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-5 py-2 text-xs font-semibold uppercase tracking-wide text-white shadow-sm transition-all hover:from-blue-500 hover:to-blue-700"
            >
              <RotateCw className="h-4 w-4" />
              <span>RICARICA APPLICAZIONE</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

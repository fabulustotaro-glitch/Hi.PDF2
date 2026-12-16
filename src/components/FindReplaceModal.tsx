import { Replace, Search, Trash2, X } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import type { PdfPageModel } from '../types/pdf';

interface FindReplaceModalProps {
  isOpen: boolean;
  pages: PdfPageModel[];
  onClose: () => void;
  onSelectMatch: (pageIndex: number, blockId: string) => void;
  onReplaceAll: (search: string, replacement: string, caseSensitive: boolean) => number;
  onDeleteAllMatches: (search: string, caseSensitive: boolean) => number;
}

export const FindReplaceModal: React.FC<FindReplaceModalProps> = ({
  isOpen,
  pages,
  onClose,
  onSelectMatch,
  onReplaceAll,
  onDeleteAllMatches,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const matches = useMemo(() => {
    if (!searchTerm.trim()) return [];
    const needle = caseSensitive ? searchTerm : searchTerm.toLowerCase();
    const list: Array<{ pageIndex: number; blockId: string; text: string }> = [];

    pages.forEach((page, pageIndex) => {
      page.blocks.forEach((block) => {
        if (block.isDeleted) return;
        const haystack = caseSensitive ? block.text : block.text.toLowerCase();
        if (haystack.includes(needle)) {
          list.push({ pageIndex, blockId: block.id, text: block.text });
        }
      });
    });
    return list;
  }, [pages, searchTerm, caseSensitive]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[1px] dark:bg-slate-950/75 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Cerca e sostituisci testo"
    >
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900 sm:rounded-xl">
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>

        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800 sm:px-5 sm:py-4">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Cerca, sostituisci o rimuovi
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 sm:min-h-0 sm:min-w-0 sm:p-1.5"
            aria-label="Chiudi"
          >
            <X className="h-5 w-5 sm:h-4 sm:w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 pb-safe sm:p-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Testo da cercare in tutte le pagine
            </label>
            <input
              type="text"
              autoFocus
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setFeedback(null);
              }}
              placeholder="Es. Riservato, 2026, Marco..."
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 sm:min-h-0 sm:text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Sostituisci con
            </label>
            <input
              type="text"
              value={replaceTerm}
              onChange={(e) => {
                setReplaceTerm(e.target.value);
                setFeedback(null);
              }}
              placeholder="Nuovo testo..."
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 sm:min-h-0 sm:text-sm"
            />
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 sm:min-h-0">
            <input
              type="checkbox"
              checked={caseSensitive}
              onChange={(e) => setCaseSensitive(e.target.checked)}
              className="h-5 w-5 rounded border-slate-300 text-blue-700 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800 sm:h-4 sm:w-4"
            />
            <span>Distingui maiuscole e minuscole</span>
          </label>

          {/* Matches preview */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/70">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Risultati trovati</span>
              <span className="font-mono tabular-nums">{matches.length} blocchi</span>
            </div>
            {matches.length > 0 && (
              <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                {matches.map((m) => (
                  <button
                    key={`${m.pageIndex}_${m.blockId}`}
                    type="button"
                    onClick={() => {
                      onSelectMatch(m.pageIndex, m.blockId);
                      onClose();
                    }}
                    className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded border border-transparent bg-white px-2.5 py-2 text-left text-xs text-slate-700 hover:border-blue-300 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:text-white sm:min-h-0 sm:py-1.5"
                  >
                    <span className="truncate">{m.text}</span>
                    <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
                      Pag. {m.pageIndex + 1}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {feedback && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-300">
              {feedback}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
            <button
              type="button"
              disabled={matches.length === 0}
              onClick={() => {
                const count = onDeleteAllMatches(searchTerm, caseSensitive);
                setFeedback(`Cancellati ${count} blocchi contenenti "${searchTerm}".`);
              }}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-red-200/90 bg-red-50/90 px-3.5 py-2 text-xs font-semibold uppercase tracking-wide text-red-700 shadow-[0_1px_2px_rgba(185,28,28,0.06)] transition-all duration-150 hover:border-red-300 hover:bg-red-100/90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-800/80 dark:bg-red-950/50 dark:text-red-300 dark:hover:border-red-700 dark:hover:bg-red-950/80 whitespace-nowrap sm:min-h-0 sm:w-auto"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>CANCELLA TUTTI I BLOCCHI TROVATI</span>
            </button>

            <button
              type="button"
              disabled={matches.length === 0}
              onClick={() => {
                const count = onReplaceAll(searchTerm, replaceTerm, caseSensitive);
                setFeedback(`Sostituite ${count} occorrenze nel documento.`);
              }}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 hover:shadow-[0_4px_12px_-2px_rgba(29,78,216,0.34),inset_0_1px_0_rgba(255,255,255,0.22)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap sm:min-h-0 sm:w-auto"
            >
              <Replace className="h-3.5 w-3.5" />
              <span>SOSTITUISCI TUTTO ({matches.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

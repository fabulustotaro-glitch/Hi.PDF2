import {
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Italic,
  Layers,
  MousePointer2,
  Palette,
  Pencil,
  Redo2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  TextCursorInput,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EditorTool, FontFamilyKind, PdfImageRegion, TextBlock } from '../types/pdf';
import { getVisualViewportRect, useAnchoredFloatingMenu } from '../utils/useViewportClamp';
import { SuiteToolbarShell, SuiteToolbarTile, type SuiteToolbarTone } from './SuiteToolbarShell';

const QUICK_TEXT_COLORS = ['#0f172a', '#1d4ed8', '#15803d', '#b91c1c', '#475569', '#ffffff'];

interface StudioToolbarProps {
  tool: EditorTool;
  onSelectTool: (tool: EditorTool) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  showTextFrames: boolean;
  onToggleTextFrames: () => void;
  activePageIndex: number;
  totalPages: number;
  selectedBlocksCount: number;
  selectedBlocks?: TextBlock[];
  totalActiveBlocksOnPage?: number;
  onDeleteSelectedBlocks?: () => void;
  onRestoreSelectedBlocks?: () => void;
  onSelectAllBlocksOnPage?: () => void;
  onUpdateSelectedBlockStyle?: (patch: Partial<TextBlock>) => void;
  selectedImages?: PdfImageRegion[];
  selectedPageIndex?: number;
  onDeleteSelectedImages?: () => void;
  onRestoreSelectedImages?: () => void;
  onClearSelection?: () => void;
  totalEditsCount: number;
  canResetDocument?: boolean;
  onOpenFind: () => void;
  onResetDocument: () => void;
  onOpenPagesDrawer: () => void;
  onOpenInspector: () => void;
}

const TOOL_LABELS: Record<EditorTool, string> = {
  select: 'Seleziona',
  multiSelect: 'Multipla',
  rangeSelect: 'Continua',
  addText: 'Testo',
  eraseArea: 'Cancella',
};

const TOOL_DETAILS: Array<{
  id: EditorTool;
  label: string;
  description: string;
  tone: SuiteToolbarTone;
}> = [
  {
    id: 'select',
    label: 'Seleziona',
    description: 'Modifica o sposta un testo o immagine',
    tone: 'slate',
  },
  {
    id: 'multiSelect',
    label: 'Selezione multipla',
    description: 'Trascina o clicca più elementi insieme',
    tone: 'blue',
  },
  {
    id: 'rangeSelect',
    label: 'Selezione continua',
    description: 'Seleziona un intervallo tra due righe',
    tone: 'indigo',
  },
  {
    id: 'addText',
    label: 'Nuovo testo',
    description: 'Inserisci un blocco di testo sulla pagina',
    tone: 'emerald',
  },
  {
    id: 'eraseArea',
    label: 'Cancella area',
    description: 'Copri o rimuovi un riquadro rettangolare',
    tone: 'red',
  },
];

const TOOL_ICONS: Record<EditorTool, React.FC<{ className?: string }>> = {
  select: MousePointer2,
  multiSelect: CheckSquare,
  rangeSelect: TextCursorInput,
  addText: Type,
  eraseArea: Eraser,
};

const TOOL_ACCENT_TEXT: Record<EditorTool, string> = {
  select: 'text-slate-700 dark:text-slate-200',
  multiSelect: 'text-blue-600 dark:text-blue-400',
  rangeSelect: 'text-indigo-600 dark:text-indigo-400',
  addText: 'text-emerald-600 dark:text-emerald-400',
  eraseArea: 'text-red-600 dark:text-red-400',
};

export const StudioToolbar: React.FC<StudioToolbarProps> = React.memo(({
  tool,
  onSelectTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  showTextFrames,
  onToggleTextFrames,
  activePageIndex,
  totalPages,
  selectedBlocksCount,
  selectedBlocks = [],
  totalActiveBlocksOnPage = 0,
  onDeleteSelectedBlocks,
  onRestoreSelectedBlocks,
  onSelectAllBlocksOnPage,
  onUpdateSelectedBlockStyle,
  selectedImages = [],
  selectedPageIndex,
  onDeleteSelectedImages,
  onRestoreSelectedImages,
  onClearSelection,
  totalEditsCount,
  canResetDocument,
  onOpenFind,
  onResetDocument,
  onOpenPagesDrawer,
  onOpenInspector,
}) => {
  const canReset = canResetDocument ?? totalEditsCount > 0;
  const hasTextSelection = selectedBlocks.length > 0;
  const hasImageSelection = !hasTextSelection && selectedImages.length > 0;
  const anyImageModifiedOrDeleted = selectedImages.some((img) => img.isModified || img.isDeleted);
  const allImagesDeleted = hasImageSelection && selectedImages.every((img) => img.isDeleted);
  const selectionDisplayPageIndex = selectedPageIndex ?? activePageIndex;

  const primaryBlock = selectedBlocks[0] ?? null;
  const primaryFontSize = primaryBlock?.fontSize;
  const primaryBlockId = primaryBlock?.id;
  const anyTextModifiedOrDeleted = selectedBlocks.some(
    (b) => (b.isModified || b.isDeleted) && b.source !== 'added'
  );
  const allTextDeleted = hasTextSelection && selectedBlocks.every((b) => b.isDeleted);

  const [copied, setCopied] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [fontSizeInput, setFontSizeInput] = useState<string>(
    primaryFontSize ? String(primaryFontSize) : '12'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [tabletToolMenuOpen, setTabletToolMenuOpen] = useState(false);

  const tabletToolRef = useRef<HTMLDivElement>(null);
  const { triggerRef: tabletToolButtonRef, menuRef: tabletToolMenuRef } = useAnchoredFloatingMenu<
    HTMLButtonElement,
    HTMLDivElement
  >(tabletToolMenuOpen, { align: 'left', fallbackWidth: 288 });

  const mdStyleButtonRef = useRef<HTMLButtonElement>(null);
  const mobileStyleButtonRef = useRef<HTMLButtonElement>(null);
  const activeStyleButtonRef = useRef<HTMLButtonElement | null>(null);
  const stylePopoverRef = useRef<HTMLDivElement>(null);
  const ActiveToolIcon = TOOL_ICONS[tool];

  useEffect(() => {
    const syncViewport = () => setIsMobileViewport(window.innerWidth < 640);
    syncViewport();
    window.addEventListener('resize', syncViewport, { passive: true });
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  useEffect(() => {
    if (primaryFontSize !== undefined) {
      setFontSizeInput(String(primaryFontSize));
    }
  }, [primaryBlockId, primaryFontSize]);

  useEffect(() => {
    if (!hasTextSelection) {
      setStyleOpen(false);
      setCopied(false);
    }
  }, [hasTextSelection]);

  useLayoutEffect(() => {
    const el = stylePopoverRef.current;
    if (!styleOpen || !el || isMobileViewport) {
      if (el) {
        el.style.left = '';
        el.style.top = '';
        el.style.maxWidth = '';
        el.style.maxHeight = '';
      }
      return;
    }

    const margin = 8;
    const gap = 6;
    const updateStylePosition = () => {
      const vv = getVisualViewportRect();
      const maxAllowedWidth = Math.max(200, Math.floor(vv.width - margin * 2));
      const maxAllowedHeight = Math.max(140, Math.floor(vv.height - margin * 2));

      el.style.maxWidth = `${maxAllowedWidth}px`;
      el.style.maxHeight = '';

      const menuWidth = Math.min(el.offsetWidth || 288, maxAllowedWidth);
      const naturalHeight = Math.min(maxAllowedHeight, el.scrollHeight || el.offsetHeight || 280);

      const candidates = [
        activeStyleButtonRef.current,
        mdStyleButtonRef.current,
        mobileStyleButtonRef.current,
      ];
      const anchor =
        candidates.find((btn) => {
          if (!btn) return false;
          const r = btn.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        }) ?? null;

      if (!anchor) {
        const left = Math.max(vv.left + margin, vv.left + (vv.width - menuWidth) / 2);
        const availH = maxAllowedHeight;
        const renderedH = Math.min(naturalHeight, availH);
        const top = Math.max(vv.top + margin, vv.bottom - margin - renderedH);
        el.style.left = `${Math.round(left)}px`;
        el.style.top = `${Math.round(top)}px`;
        el.style.maxHeight = `${Math.round(availH)}px`;
        return;
      }

      const tRect = anchor.getBoundingClientRect();
      const preferredLeft =
        vv.width < 640 ? tRect.left + tRect.width / 2 - menuWidth / 2 : tRect.left;
      const clampedLeft = Math.max(
        vv.left + margin,
        Math.min(vv.right - margin - menuWidth, preferredLeft)
      );

      const spaceBelow = Math.max(0, vv.bottom - margin - (tRect.bottom + gap));
      const spaceAbove = Math.max(0, tRect.top - gap - (vv.top + margin));
      const openUpward = spaceBelow < naturalHeight && spaceAbove > spaceBelow;
      const availHeight = Math.min(
        maxAllowedHeight,
        Math.max(140, openUpward ? spaceAbove : spaceBelow)
      );
      const renderedHeight = Math.min(naturalHeight, availHeight);
      const top = openUpward
        ? Math.max(vv.top + margin, tRect.top - gap - renderedHeight)
        : Math.max(
            vv.top + margin,
            Math.min(vv.bottom - margin - renderedHeight, tRect.bottom + gap)
          );

      el.style.left = `${Math.round(clampedLeft)}px`;
      el.style.top = `${Math.round(top)}px`;
      el.style.maxHeight = `${Math.round(availHeight)}px`;
    };

    updateStylePosition();
    const rafId = window.requestAnimationFrame(updateStylePosition);
    window.addEventListener('resize', updateStylePosition, { passive: true });
    window.addEventListener('scroll', updateStylePosition, { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', updateStylePosition);
    window.visualViewport?.addEventListener('scroll', updateStylePosition);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateStylePosition);
      ro.observe(el);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateStylePosition);
      window.removeEventListener('scroll', updateStylePosition, true);
      window.visualViewport?.removeEventListener('resize', updateStylePosition);
      window.visualViewport?.removeEventListener('scroll', updateStylePosition);
      ro?.disconnect();
      el.style.left = '';
      el.style.top = '';
      el.style.maxWidth = '';
      el.style.maxHeight = '';
    };
  }, [styleOpen, selectedBlocks.length, isMobileViewport]);

  useEffect(() => {
    if (!tabletToolMenuOpen && !styleOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        tabletToolMenuOpen &&
        tabletToolRef.current &&
        target &&
        !tabletToolRef.current.contains(target) &&
        (!tabletToolMenuRef.current || !tabletToolMenuRef.current.contains(target))
      ) {
        setTabletToolMenuOpen(false);
      }
      if (styleOpen && target && !target.closest('[data-style-menu="true"]')) {
        setStyleOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTabletToolMenuOpen(false);
        setStyleOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [tabletToolMenuOpen, styleOpen, tabletToolMenuRef]);

  const handleCopyText = async () => {
    const ordered = [...selectedBlocks]
      .filter((b) => !b.isDeleted)
      .sort((a, b) =>
        Math.abs(a.y - b.y) <= Math.min(a.height, b.height) * 0.55 ? a.x - b.x : a.y - b.y
      );

    let result = '';
    for (let i = 0; i < ordered.length; i++) {
      const curr = ordered[i];
      if (i > 0) {
        const prev = ordered[i - 1];
        const sameLine = Math.abs(curr.y - prev.y) <= Math.min(curr.height, prev.height) * 0.55;
        result += sameLine ? ' ' : '\n';
      }
      result += curr.text;
    }

    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  const renderStylePopover = () => {
    if (!styleOpen || !primaryBlock || !onUpdateSelectedBlockStyle || typeof document === 'undefined') {
      return null;
    }

    const styleFormBody = (
      <div className="space-y-3.5 sm:space-y-3">
        <div className="grid grid-cols-2 gap-2.5 sm:gap-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Font
            </label>
            <select
              value={
                primaryBlock.useOriginalFont !== false &&
                (primaryBlock.pdfFontName ||
                  primaryBlock.originalFontLabel ||
                  primaryBlock.pdfBaseFontName)
                  ? 'original'
                  : primaryBlock.fontFamily
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'original') {
                  onUpdateSelectedBlockStyle({ useOriginalFont: true, isModified: true });
                } else {
                  onUpdateSelectedBlockStyle({
                    fontFamily: val as FontFamilyKind,
                    useOriginalFont: false,
                    isModified: true,
                  });
                }
              }}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 sm:min-h-0 sm:rounded-md sm:px-2 sm:py-1 sm:text-xs"
            >
              {(primaryBlock.pdfFontName ||
                primaryBlock.originalFontLabel ||
                primaryBlock.pdfBaseFontName) && (
                <option value="original">
                  Originale ({primaryBlock.originalFontLabel || 'PDF'})
                </option>
              )}
              <option value="sans">Sans-serif</option>
              <option value="serif">Serif</option>
              <option value="mono">Monospace</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Dimensione (pt)
            </label>
            <input
              type="number"
              min={6}
              max={96}
              step={0.5}
              value={fontSizeInput}
              onChange={(e) => {
                const raw = e.target.value;
                setFontSizeInput(raw);
                const val = parseFloat(raw);
                if (!Number.isNaN(val) && val >= 6 && val <= 96) {
                  onUpdateSelectedBlockStyle({ fontSize: val, isModified: true });
                }
              }}
              onBlur={() => {
                const val = parseFloat(fontSizeInput);
                if (Number.isNaN(val)) {
                  setFontSizeInput(String(primaryBlock.fontSize));
                } else {
                  const clamped = Math.max(6, Math.min(96, val));
                  setFontSizeInput(String(clamped));
                  if (clamped !== primaryBlock.fontSize) {
                    onUpdateSelectedBlockStyle({ fontSize: clamped, isModified: true });
                  }
                }
              }}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 sm:min-h-0 sm:rounded-md sm:px-2 sm:py-1 sm:text-xs"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onUpdateSelectedBlockStyle({ isBold: !primaryBlock.isBold, isModified: true })
            }
            className={`inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold uppercase tracking-wide shadow-2xs transition-all duration-150 active:scale-[0.97] sm:min-h-0 sm:rounded-lg sm:px-2.5 sm:py-1.5 sm:text-[11px] ${
              primaryBlock.isBold
                ? 'border-blue-500/80 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Bold className="h-3.5 w-3.5" />
            <span>GRASSETTO</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateSelectedBlockStyle({ isItalic: !primaryBlock.isItalic, isModified: true })
            }
            className={`inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold uppercase tracking-wide shadow-2xs transition-all duration-150 active:scale-[0.97] sm:min-h-0 sm:rounded-lg sm:px-2.5 sm:py-1.5 sm:text-[11px] ${
              primaryBlock.isItalic
                ? 'border-blue-500/80 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Italic className="h-3.5 w-3.5" />
            <span>CORSIVO</span>
          </button>
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Colore testo
          </label>
          <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-1.5">
            {QUICK_TEXT_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => onUpdateSelectedBlockStyle({ color: hex, isModified: true })}
                style={{ backgroundColor: hex }}
                title={hex}
                className={`h-9 w-9 rounded-lg border transition-transform hover:scale-105 sm:h-6 sm:w-6 sm:rounded-md ${
                  primaryBlock.color.toLowerCase() === hex
                    ? 'border-blue-600 ring-2 ring-blue-600/30'
                    : 'border-slate-300 dark:border-slate-600'
                }`}
              />
            ))}
            <input
              type="color"
              value={primaryBlock.color}
              onChange={(e) =>
                onUpdateSelectedBlockStyle({ color: e.target.value, isModified: true })
              }
              className="h-9 w-10 cursor-pointer rounded-lg border border-slate-300 bg-transparent p-0 dark:border-slate-600 sm:ml-auto sm:h-6 sm:w-7 sm:rounded"
              title="Colore personalizzato"
            />
          </div>
        </div>
      </div>
    );

    if (isMobileViewport) {
      return createPortal(
        <>
          <div
            onClick={() => setStyleOpen(false)}
            className="fixed inset-0 z-[65] bg-slate-900/40 backdrop-blur-[1px] dark:bg-slate-950/65"
          />
          <div
            ref={stylePopoverRef}
            data-style-menu="true"
            role="dialog"
            aria-modal="true"
            aria-label="Stile testo selezionato"
            className="fixed inset-x-0 bottom-0 z-[70] max-h-[82dvh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-slate-200 bg-white px-4 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" aria-hidden="true" />
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-900 dark:text-slate-100">
                Stile · {selectedBlocks.length} {selectedBlocks.length === 1 ? 'blocco' : 'blocchi'}
              </span>
              <button
                type="button"
                onClick={() => setStyleOpen(false)}
                aria-label="Chiudi menu stile"
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {styleFormBody}
          </div>
        </>,
        document.body
      );
    }

    return createPortal(
      <div
        ref={stylePopoverRef}
        data-style-menu="true"
        className="fixed z-[70] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-800 sm:p-3.5"
      >
        <div className="mb-3 flex items-center justify-between sm:mb-2.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-900 dark:text-slate-100">
            Stile per {selectedBlocks.length} {selectedBlocks.length === 1 ? 'blocco' : 'blocchi'}
          </span>
          <button
            type="button"
            onClick={() => setStyleOpen(false)}
            aria-label="Chiudi menu stile"
            className="inline-flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200 sm:min-h-0 sm:min-w-0 sm:p-0.5"
          >
            <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
          </button>
        </div>
        {styleFormBody}
      </div>,
      document.body
    );
  };

  const handleMobileAction = (fn: () => void) => {
    setMobileMenuOpen(false);
    fn();
  };

  const desktopDockContent = (
    <div className="flex w-full flex-col items-center gap-1">
      {/* Desktop (>= lg): 8 equal-sized, centered and edge-justified buttons */}
      <div
        role="group"
        aria-label="Strumenti di modifica"
        className="hidden w-full grid-cols-8 items-center gap-1 rounded-xl bg-slate-100/85 p-0.5 dark:bg-slate-900/75 lg:grid"
      >
        <SuiteToolbarTile
          icon={<MousePointer2 className="h-3.5 w-3.5" />}
          label="Seleziona"
          tone="slate"
          active={tool === 'select'}
          tutorialTarget="edit-tools"
          title="Seleziona, modifica o sposta un blocco di testo"
          className="w-full"
          onClick={() => onSelectTool('select')}
        />
        <SuiteToolbarTile
          icon={<CheckSquare className="h-3.5 w-3.5" />}
          label="Multipla"
          tone="blue"
          active={tool === 'multiSelect'}
          title="Selezione multipla per riquadro o clic"
          className="w-full"
          onClick={() => onSelectTool('multiSelect')}
        />
        <SuiteToolbarTile
          icon={<TextCursorInput className="h-3.5 w-3.5" />}
          label="Continua"
          tone="indigo"
          active={tool === 'rangeSelect'}
          title="Selezione continua tra due punti di testo"
          className="w-full"
          onClick={() => onSelectTool('rangeSelect')}
        />
        <SuiteToolbarTile
          icon={<Type className="h-3.5 w-3.5" />}
          label="Testo"
          tone="emerald"
          active={tool === 'addText'}
          title="Aggiungi un nuovo blocco di testo sulla pagina"
          className="w-full"
          onClick={() => onSelectTool('addText')}
        />
        <SuiteToolbarTile
          icon={<Eraser className="h-3.5 w-3.5" />}
          label="Cancella"
          tone="red"
          active={tool === 'eraseArea'}
          title="Cancella definitivamente un'area rettangolare"
          className="w-full"
          onClick={() => onSelectTool('eraseArea')}
        />

        <button
          type="button"
          disabled={!canReset}
          onClick={onResetDocument}
          title={
            canReset
              ? 'Ripristina tutte le modifiche al PDF originale'
              : 'Nessuna modifica da ripristinare'
          }
          className="relative inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide text-amber-700 transition-all duration-150 before:pointer-events-none before:absolute before:top-1.5 before:bottom-1.5 before:-left-[2.5px] before:w-px before:bg-slate-200/90 hover:bg-white hover:text-amber-900 hover:shadow-[0_1px_3px_rgba(15,23,42,0.1)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-amber-300 dark:before:bg-slate-700 dark:hover:bg-slate-800 dark:hover:text-amber-200 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span>Ripristina</span>
        </button>

        <button
          type="button"
          onClick={onToggleTextFrames}
          title="Mostra o nascondi i riquadri dei blocchi di testo"
          aria-pressed={showTextFrames}
          className={`relative inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide transition-all before:pointer-events-none before:absolute before:top-1.5 before:bottom-1.5 before:-left-[2.5px] before:w-px before:bg-slate-200/90 active:scale-[0.97] dark:before:bg-slate-700 whitespace-nowrap ${
            showTextFrames
              ? 'bg-white text-blue-700 shadow-[0_1px_3px_rgba(15,23,42,0.1)] ring-1 ring-blue-500/25 dark:bg-slate-700 dark:text-blue-300 dark:ring-blue-400/40'
              : 'text-slate-600 hover:bg-white/75 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
          }`}
        >
          {showTextFrames ? (
            <Eye className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <EyeOff className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>EVIDENZIA</span>
        </button>

        <button
          type="button"
          onClick={onOpenFind}
          title="Cerca e sostituisci testo (Ctrl+F)"
          className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600 transition-colors hover:bg-white/75 hover:text-slate-950 active:scale-[0.97] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap"
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <span>CERCA</span>
        </button>
      </div>

      {/* Tablet (md to < lg): 6 equal-sized, centered and edge-justified buttons */}
      <div className="grid w-full grid-cols-6 items-center gap-1 rounded-xl bg-slate-100/85 p-0.5 dark:bg-slate-900/75 lg:hidden">
        {/* Strumento attivo dropdown */}
        <div ref={tabletToolRef} className="relative w-full">
          <button
            ref={tabletToolButtonRef}
            type="button"
            data-tutorial-target="edit-tools"
            onClick={() => setTabletToolMenuOpen((v) => !v)}
            aria-expanded={tabletToolMenuOpen}
            title="Scegli strumento di modifica"
            className={`inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] border px-2 text-[11px] font-semibold uppercase tracking-wide transition-colors whitespace-nowrap ${
              tabletToolMenuOpen
                ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-600 dark:bg-blue-600'
                : 'border-slate-200/90 bg-white text-slate-800 shadow-2xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <ActiveToolIcon
              className={`h-3.5 w-3.5 shrink-0 ${
                tabletToolMenuOpen ? 'text-white' : TOOL_ACCENT_TEXT[tool]
              }`}
            />
            <span className="truncate">{TOOL_LABELS[tool]}</span>
            <ChevronDown
              className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                tabletToolMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {tabletToolMenuOpen &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                ref={tabletToolMenuRef}
                className="fixed z-[70] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200/95 bg-white p-1.5 shadow-[0_12px_30px_-8px_rgba(15,23,42,0.22)] dark:border-slate-700 dark:bg-slate-800 dark:shadow-[0_14px_34px_-8px_rgba(0,0,0,0.65)]"
              >
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Strumenti di modifica
              </div>
              {TOOL_DETAILS.map((item) => {
                const Icon = TOOL_ICONS[item.id];
                const isSelected = tool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTool(item.id);
                      setTabletToolMenuOpen(false);
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? 'bg-blue-50/90 text-blue-900 dark:bg-blue-950/60 dark:text-blue-100'
                        : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-700/80'
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        isSelected
                          ? 'bg-white text-blue-600 shadow-2xs dark:bg-blue-900 dark:text-blue-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11px] font-semibold uppercase tracking-wide">
                        {item.label}
                      </span>
                      <span className="block truncate text-[10px] text-slate-500 dark:text-slate-400">
                        {item.description}
                      </span>
                    </span>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    )}
                  </button>
                );
              })}
              </div>,
              document.body
            )}
        </div>

        <button
          type="button"
          disabled={!canReset}
          onClick={onResetDocument}
          title={
            canReset
              ? 'Ripristina tutte le modifiche al PDF originale'
              : 'Nessuna modifica da ripristinare'
          }
          className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide text-amber-700 transition-colors hover:bg-white hover:text-amber-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-amber-300 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span>Ripristina</span>
        </button>

        <button
          type="button"
          onClick={onToggleTextFrames}
          title="Mostra o nascondi i riquadri dei blocchi di testo"
          aria-pressed={showTextFrames}
          className={`relative inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide transition-colors before:pointer-events-none before:absolute before:top-1.5 before:bottom-1.5 before:-left-[2.5px] before:w-px before:bg-slate-200/90 dark:before:bg-slate-700 whitespace-nowrap ${
            showTextFrames
              ? 'bg-white text-blue-700 shadow-2xs ring-1 ring-blue-500/25 dark:bg-slate-700 dark:text-blue-300 dark:ring-blue-400/40'
              : 'text-slate-700 hover:bg-white/75 hover:text-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
          }`}
        >
          {showTextFrames ? (
            <Eye className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <EyeOff className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>EVIDENZIA</span>
        </button>

        <button
          type="button"
          onClick={onOpenFind}
          title="Cerca e sostituisci testo (Ctrl+F)"
          className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors hover:bg-white/75 hover:text-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap"
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <span>CERCA</span>
        </button>

        {/* Quick Drawers: Pagine & Stile */}
        <button
          type="button"
          onClick={onOpenPagesDrawer}
          title="Gestisci ordine e rotazione pagine"
          className="relative inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 transition-colors before:pointer-events-none before:absolute before:top-1.5 before:bottom-1.5 before:-left-[2.5px] before:w-px before:bg-slate-200/90 hover:bg-white/75 hover:text-slate-950 dark:text-slate-200 dark:before:bg-slate-700 dark:hover:bg-slate-800 dark:hover:text-white whitespace-nowrap"
        >
          <Layers className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <span>Pagine</span>
          <span className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
            {activePageIndex + 1}/{totalPages}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenInspector}
          title="Proprietà testo, immagine e pagina"
          className={`inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] px-2 text-[11px] font-semibold uppercase tracking-wide transition-colors whitespace-nowrap ${
            selectedBlocksCount > 0
              ? 'bg-white text-blue-700 shadow-2xs ring-1 ring-blue-500/25 dark:bg-slate-700 dark:text-blue-300 dark:ring-blue-400/40'
              : 'text-slate-700 hover:bg-white/75 hover:text-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
          <span>{selectedBlocksCount > 0 ? `STILE (${selectedBlocksCount})` : 'STILE'}</span>
        </button>
      </div>

      {/* Cronologia modifiche (Annulla / Ripeti) centrata su desktop e tablet */}
      <div
        role="group"
        aria-label="Cronologia modifiche"
        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-100/85 p-0.5 dark:bg-slate-900/75"
      >
        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label="Annulla (Ctrl+Z)"
          title="Annulla (Ctrl+Z)"
          className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] border border-blue-700/80 bg-gradient-to-b from-blue-600 to-blue-700 text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:pointer-events-none disabled:opacity-35 dark:border-white/70 dark:bg-none dark:bg-slate-100 dark:text-slate-900 dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)] dark:hover:bg-white"
        >
          <Undo2 className="h-3.5 w-3.5 shrink-0" />
        </button>
        <button
          type="button"
          disabled={!canRedo}
          onClick={onRedo}
          aria-label="Ripeti (Ctrl+Y)"
          title="Ripeti (Ctrl+Y)"
          className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] border border-blue-700/80 bg-gradient-to-b from-blue-600 to-blue-700 text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:pointer-events-none disabled:opacity-35 dark:border-white/70 dark:bg-none dark:bg-slate-100 dark:text-slate-900 dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)] dark:hover:bg-white"
        >
          <Redo2 className="h-3.5 w-3.5 shrink-0" />
        </button>
      </div>
    </div>
  );

  const mobileBar = (
    <div className="mx-auto flex w-full max-w-lg flex-col">
      <div className="grid w-full grid-cols-5 items-stretch gap-1 px-2 py-1.5">
        <button
          type="button"
          data-tutorial-target="edit-tools"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          title="Scegli strumento di modifica"
          className={`flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-1 text-center transition-all duration-150 active:scale-[0.98] whitespace-nowrap ${
            mobileMenuOpen
              ? 'border-slate-900 bg-slate-900 text-white shadow-xs dark:border-blue-600 dark:bg-blue-600'
              : 'border-slate-200/90 bg-white text-slate-800 shadow-2xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
          }`}
        >
          <span className="inline-flex items-center justify-center gap-0.5">
            <ActiveToolIcon
              className={`h-3.5 w-3.5 shrink-0 ${mobileMenuOpen ? 'text-white' : TOOL_ACCENT_TEXT[tool]}`}
            />
            <ChevronDown
              className={`h-2.5 w-2.5 shrink-0 opacity-75 transition-transform duration-150 ${
                mobileMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </span>
          <span className="max-w-full truncate text-[9.5px] font-semibold uppercase tracking-tight leading-none">
            {TOOL_LABELS[tool]}
          </span>
        </button>

        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label="Annulla"
          title="Annulla"
          className="flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-blue-700/80 bg-gradient-to-b from-blue-600 to-blue-700 px-1 text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-35 dark:border-white/70 dark:bg-none dark:bg-slate-100 dark:text-slate-900 dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)] dark:hover:bg-white whitespace-nowrap"
        >
          <Undo2 className="h-3.5 w-3.5 shrink-0" />
          <span className="text-[9.5px] font-semibold uppercase tracking-tight leading-none">
            Annulla
          </span>
        </button>

        <button
          type="button"
          disabled={!canRedo}
          onClick={onRedo}
          aria-label="Ripeti"
          title="Ripeti"
          className="flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-blue-700/80 bg-gradient-to-b from-blue-600 to-blue-700 px-1 text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:from-blue-500 hover:to-blue-700 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-35 dark:border-white/70 dark:bg-none dark:bg-slate-100 dark:text-slate-900 dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)] dark:hover:bg-white whitespace-nowrap"
        >
          <Redo2 className="h-3.5 w-3.5 shrink-0" />
          <span className="text-[9.5px] font-semibold uppercase tracking-tight leading-none">
            Ripeti
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenPagesDrawer}
          aria-label="Pagine documento"
          title="Gestisci pagine"
          className="flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-slate-200/90 bg-white px-1 text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <Layers className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <span className="font-mono text-[9.5px] font-semibold tabular-nums leading-none">
            {activePageIndex + 1}/{totalPages}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenInspector}
          aria-label="Proprietà e stile"
          title="Proprietà e stile"
          className={`flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-1 shadow-2xs transition-colors active:scale-[0.98] whitespace-nowrap ${
            selectedBlocksCount > 0
              ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
              : 'border-slate-200/90 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
          <span className="max-w-full truncate text-[9.5px] font-semibold uppercase tracking-tight leading-none">
            {selectedBlocksCount > 0 ? `Stile (${selectedBlocksCount})` : 'Stile'}
          </span>
        </button>
      </div>

      {hasTextSelection && (
        <div className="flex w-full flex-col border-t border-slate-200/80 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold">
              <span className="font-mono text-blue-700 tabular-nums dark:text-blue-300">
                {selectedBlocks.length} {selectedBlocks.length === 1 ? 'blocco' : 'blocchi'}
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                Pag. {selectionDisplayPageIndex + 1}
              </span>
            </div>

            {onClearSelection && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={onClearSelection}
                  title="Deseleziona tutto"
                  aria-label="Deseleziona tutto"
                  className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          <div className="grid w-full grid-flow-col auto-cols-fr items-stretch gap-1 px-2 pb-1.5">
            <button
              type="button"
              onClick={onOpenInspector}
              className="flex h-11 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-blue-200/90 bg-blue-50/90 px-0.5 text-center text-blue-800 shadow-2xs transition-colors duration-100 active:scale-[0.98] dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200 whitespace-nowrap"
            >
              <Pencil className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-full truncate text-[9px] font-semibold uppercase tracking-tight leading-none">
                Modifica
              </span>
            </button>

            {totalActiveBlocksOnPage > 0 && onSelectAllBlocksOnPage && (() => {
              const allBlocksSelected = selectedBlocks.length >= totalActiveBlocksOnPage;
              return (
                <button
                  type="button"
                  aria-pressed={allBlocksSelected}
                  onClick={() => {
                    if (allBlocksSelected && onClearSelection) {
                      onClearSelection();
                    } else {
                      onSelectAllBlocksOnPage();
                    }
                  }}
                  title={
                    allBlocksSelected
                      ? 'Deseleziona tutti i blocchi della pagina'
                      : 'Seleziona tutti i blocchi della pagina'
                  }
                  className={`flex h-11 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-0.5 text-center shadow-2xs transition-colors duration-100 active:scale-[0.98] whitespace-nowrap ${
                    allBlocksSelected
                      ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/70 dark:text-indigo-200'
                      : 'border-slate-200/90 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                  <span className="max-w-full truncate text-[9px] font-semibold uppercase tracking-tight leading-none">
                    Tutto ({totalActiveBlocksOnPage})
                  </span>
                </button>
              );
            })()}

            <button
              type="button"
              onClick={handleCopyText}
              className="flex h-11 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-slate-200/90 bg-white px-0.5 text-center text-slate-700 shadow-2xs transition-colors duration-100 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
              )}
              <span className="max-w-full truncate text-[9px] font-semibold uppercase tracking-tight leading-none">
                {copied ? 'Copiato' : 'Copia'}
              </span>
            </button>

            {onUpdateSelectedBlockStyle && (
              <div data-style-menu="true" className="relative flex min-w-0 w-full">
                <button
                  ref={mobileStyleButtonRef}
                  type="button"
                  onClick={() => {
                    activeStyleButtonRef.current = mobileStyleButtonRef.current;
                    setStyleOpen((v) => !v);
                  }}
                  className={`flex h-11 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-0.5 text-center shadow-2xs transition-colors duration-100 active:scale-[0.98] whitespace-nowrap ${
                    styleOpen
                      ? 'border-blue-500 bg-blue-50/90 text-blue-900 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
                      : 'border-slate-200/90 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <Palette className="h-3.5 w-3.5 shrink-0 text-slate-600 dark:text-slate-300" />
                  <span className="max-w-full truncate text-[9px] font-semibold uppercase tracking-tight leading-none">
                    Stile
                  </span>
                </button>
              </div>
            )}

            {anyTextModifiedOrDeleted && onRestoreSelectedBlocks && (
              <button
                type="button"
                onClick={onRestoreSelectedBlocks}
                className="flex h-11 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-amber-200/90 bg-amber-50/85 px-0.5 text-center text-amber-800 shadow-2xs transition-colors duration-100 active:scale-[0.98] dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-full truncate text-[9px] font-semibold uppercase tracking-tight leading-none">
                  Ripristina
                </span>
              </button>
            )}

            {!allTextDeleted && onDeleteSelectedBlocks && (
              <button
                type="button"
                onClick={onDeleteSelectedBlocks}
                className="flex h-11 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-red-200/90 bg-red-50/85 px-0.5 text-center text-red-700 shadow-2xs transition-colors duration-100 active:scale-[0.98] dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-full truncate text-[9px] font-semibold uppercase tracking-tight leading-none">
                  Elimina
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {hasImageSelection && (
        <div className="flex w-full flex-col border-t border-slate-200/80 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold">
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="font-mono text-emerald-700 tabular-nums dark:text-emerald-300">
                {selectedImages.length} {selectedImages.length === 1 ? 'immagine' : 'immagini'}
              </span>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                Pag. {selectionDisplayPageIndex + 1}
              </span>
            </div>

            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                title="Deseleziona immagine"
                aria-label="Deseleziona immagine"
                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="grid w-full grid-flow-col auto-cols-fr items-stretch gap-1 px-2 pb-1.5">
            <button
              type="button"
              onClick={onOpenInspector}
              className="flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-emerald-200/90 bg-emerald-50/90 px-1 text-center text-emerald-800 shadow-2xs transition-all duration-150 active:scale-[0.98] dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 whitespace-nowrap"
            >
              <Pencil className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-full truncate text-[9.5px] font-semibold uppercase tracking-tight leading-none">
                Dimensioni
              </span>
            </button>

            {anyImageModifiedOrDeleted && onRestoreSelectedImages && (
              <button
                type="button"
                onClick={onRestoreSelectedImages}
                className="flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-amber-200/90 bg-amber-50/85 px-1 text-center text-amber-800 shadow-2xs transition-all duration-150 active:scale-[0.98] dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-full truncate text-[9.5px] font-semibold uppercase tracking-tight leading-none">
                  Ripristina
                </span>
              </button>
            )}

            {!allImagesDeleted && onDeleteSelectedImages && (
              <button
                type="button"
                onClick={onDeleteSelectedImages}
                className="flex h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-red-200/90 bg-red-50/85 px-1 text-center text-red-700 shadow-2xs transition-all duration-150 active:scale-[0.98] dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-full truncate text-[9.5px] font-semibold uppercase tracking-tight leading-none">
                  Elimina
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  const mobileToolBtn = (
    target: EditorTool,
    icon: React.ReactNode,
    label: string,
    spanTwo = false
  ) => {
    const active = tool === target;
    return (
      <button
        type="button"
        onClick={() => handleMobileAction(() => onSelectTool(target))}
        className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl px-3 text-[11px] font-semibold uppercase tracking-wide transition-all active:scale-[0.98] whitespace-nowrap ${
          spanTwo ? 'col-span-2' : ''
        } ${
          active
            ? 'bg-slate-900 text-white shadow-xs dark:bg-blue-600'
            : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/70 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
        }`}
      >
        {icon}
        <span>{label}</span>
      </button>
    );
  };

  const mobileDrawerContent = (
    <>
      <div className="w-full space-y-1.5">
        <div className="text-center text-[10px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
          Strumenti di modifica
        </div>
        <div className="grid w-full grid-cols-2 gap-1.5">
          {mobileToolBtn('select', <MousePointer2 className="h-3.5 w-3.5" />, 'Seleziona')}
          {mobileToolBtn('multiSelect', <CheckSquare className="h-3.5 w-3.5" />, 'Multipla')}
          {mobileToolBtn('rangeSelect', <TextCursorInput className="h-3.5 w-3.5" />, 'Continua')}
          {mobileToolBtn('addText', <Type className="h-3.5 w-3.5" />, 'Nuovo testo')}
          {mobileToolBtn('eraseArea', <Eraser className="h-3.5 w-3.5" />, 'Cancella')}
          <button
            type="button"
            disabled={!canReset}
            onClick={() => handleMobileAction(onResetDocument)}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-50/90 px-3 text-[11px] font-semibold uppercase tracking-wide text-amber-800 transition-all hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-amber-950/50 dark:text-amber-300 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>Ripristina</span>
          </button>
        </div>
      </div>

      <div aria-hidden="true" className="h-px w-full bg-slate-100 dark:bg-slate-800" />

      <div className="w-full space-y-1.5">
        <div className="text-center text-[10px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
          Vista e ricerca
        </div>
        <div className="grid w-full grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => handleMobileAction(onOpenFind)}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-slate-100/80 px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Search className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>CERCA TESTO</span>
          </button>

          <button
            type="button"
            onClick={() => handleMobileAction(onToggleTextFrames)}
            className={`inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl px-3 text-[11px] font-semibold uppercase tracking-wide ${
              showTextFrames
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'bg-slate-100/80 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            {showTextFrames ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            <span>EVIDENZIA</span>
          </button>
        </div>
      </div>
    </>
  );

  return (
    <>
      <SuiteToolbarShell
        ariaLabel="Barra strumenti modifica documento"
        desktopDockContent={desktopDockContent}
        mobileBar={mobileBar}
        mobileDrawerOpen={mobileMenuOpen}
        onCloseMobileDrawer={() => setMobileMenuOpen(false)}
        mobileDrawerContent={mobileDrawerContent}
      />
      {renderStylePopover()}
    </>
  );
});

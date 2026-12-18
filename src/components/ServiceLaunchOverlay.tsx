import React, { useEffect, useState } from 'react';
import type { SuiteServiceId } from './ServiceHubLanding';
import {
  ComprimiPdfIcon,
  ConvertiPdfIcon,
  EditaPdfIcon,
  ModelliPdfIcon,
  SicurezzaPdfIcon,
  UnisciPdfIcon,
} from './ServiceIcons';

export interface ServiceLaunchOrigin {
  service: SuiteServiceId;
  title: string;
  iconRect: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

interface ServiceLaunchOverlayProps {
  launch: ServiceLaunchOrigin;
  onSwitchService: (service: SuiteServiceId) => void;
  onComplete: () => void;
}

const SERVICE_VISUALS: Record<
  SuiteServiceId,
  {
    Icon: React.FC<{ className?: string }>;
    auraClass: string;
    ringBorderClass: string;
    labelClass: string;
  }
> = {
  edit: {
    Icon: EditaPdfIcon,
    auraClass: 'bg-blue-500/16 dark:bg-blue-500/22',
    ringBorderClass: 'border-blue-500/30 dark:border-blue-400/35',
    labelClass: 'text-blue-700 dark:text-blue-300',
  },
  templates: {
    Icon: ModelliPdfIcon,
    auraClass: 'bg-violet-500/16 dark:bg-violet-500/22',
    ringBorderClass: 'border-violet-500/30 dark:border-violet-400/35',
    labelClass: 'text-violet-700 dark:text-violet-300',
  },
  merge: {
    Icon: UnisciPdfIcon,
    auraClass: 'bg-indigo-500/16 dark:bg-indigo-500/22',
    ringBorderClass: 'border-indigo-500/30 dark:border-indigo-400/35',
    labelClass: 'text-indigo-700 dark:text-indigo-300',
  },
  compress: {
    Icon: ComprimiPdfIcon,
    auraClass: 'bg-red-500/15 dark:bg-red-500/22',
    ringBorderClass: 'border-red-500/30 dark:border-red-400/35',
    labelClass: 'text-red-700 dark:text-red-300',
  },
  convert: {
    Icon: ConvertiPdfIcon,
    auraClass: 'bg-emerald-500/16 dark:bg-emerald-500/22',
    ringBorderClass: 'border-emerald-500/30 dark:border-emerald-400/35',
    labelClass: 'text-emerald-700 dark:text-emerald-300',
  },
  security: {
    Icon: SicurezzaPdfIcon,
    auraClass: 'bg-amber-500/16 dark:bg-amber-500/22',
    ringBorderClass: 'border-amber-500/30 dark:border-amber-400/35',
    labelClass: 'text-amber-700 dark:text-amber-300',
  },
};

export const ServiceLaunchOverlay: React.FC<ServiceLaunchOverlayProps> = ({
  launch,
  onSwitchService,
  onComplete,
}) => {
  const [phase, setPhase] = useState<'origin' | 'center' | 'expand' | 'dissolve'>('origin');
  const visual = SERVICE_VISUALS[launch.service];
  const { Icon } = visual;

  const onSwitchRef = React.useRef(onSwitchService);
  onSwitchRef.current = onSwitchService;
  const onCompleteRef = React.useRef(onComplete);
  onCompleteRef.current = onComplete;

  // Compute exact FLIP delta from clicked icon center to viewport center
  const heroSize = 76;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const originCenterX = launch.iconRect.left + launch.iconRect.width / 2;
  const originCenterY = launch.iconRect.top + launch.iconRect.height / 2;
  const dx = originCenterX - vw / 2;
  const dy = originCenterY - vh / 2;
  const initialScale = Math.max(0.45, Math.min(1.1, launch.iconRect.width / heroSize));

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setPhase('center');
      });
    });

    const expandTimer = window.setTimeout(() => {
      setPhase('expand');
    }, 200);

    const switchTimer = window.setTimeout(() => {
      onSwitchRef.current(launch.service);
      setPhase('dissolve');
    }, 360);

    const doneTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, 560);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(expandTimer);
      window.clearTimeout(switchTimer);
      window.clearTimeout(doneTimer);
    };
  }, [launch.service]);

  const isExpanding = phase === 'expand' || phase === 'dissolve';
  const isDissolving = phase === 'dissolve';

  // Hero icon transform across phases
  const iconTransform =
    phase === 'origin'
      ? `translate3d(${dx}px, ${dy}px, 0) scale(${initialScale})`
      : phase === 'center'
        ? 'translate3d(0px, -16px, 0) scale(1)'
        : 'translate3d(0px, -34px, 0) scale(1.16)';

  const iconOpacity = isExpanding ? 0 : 1;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
      style={{
        opacity: isDissolving ? 0 : 1,
        transition: 'opacity 200ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* Expanding seamless portal backdrop blending from centered icon into the service workspace */}
      <div
        className="absolute top-1/2 left-1/2 h-[165vmax] w-[165vmax] rounded-full bg-[#F6F8FB] dark:bg-slate-900"
        style={{
          transform: isExpanding
            ? 'translate3d(-50%, -50%, 0) scale(1)'
            : 'translate3d(-50%, -50%, 0) scale(0.025)',
          opacity: isExpanding ? 1 : 0,
          transition:
            'transform 250ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease-out',
          willChange: 'transform, opacity',
        }}
      >
        <div
          className={`h-full w-full rounded-full ${visual.auraClass} opacity-35`}
          style={{
            maskImage: 'radial-gradient(circle, transparent 15%, black 55%, transparent 90%)',
            WebkitMaskImage:
              'radial-gradient(circle, transparent 15%, black 55%, transparent 90%)',
          }}
        />
      </div>

      {/* Centered soft radial ring blooming behind icon as it arrives */}
      <div
        className={`absolute top-1/2 left-1/2 h-36 w-36 rounded-full border ${visual.ringBorderClass} ${visual.auraClass}`}
        style={{
          transform:
            phase === 'origin'
              ? 'translate3d(-50%, calc(-50% - 16px), 0) scale(0.35)'
              : phase === 'center'
                ? 'translate3d(-50%, calc(-50% - 16px), 0) scale(1)'
                : 'translate3d(-50%, calc(-50% - 16px), 0) scale(2.8)',
          opacity: phase === 'center' ? 0.95 : 0,
          transition:
            'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out',
          willChange: 'transform, opacity',
        }}
      />

      {/* Centered floating icon flying smoothly from clicked card via FLIP */}
      <div className="absolute inset-0 flex items-center justify-center">
        <div
          className="flex flex-col items-center"
          style={{
            transform: iconTransform,
            opacity: iconOpacity,
            transition:
              phase === 'origin'
                ? 'none'
                : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease-out',
            willChange: 'transform, opacity',
          }}
        >
          <div className="flex h-[76px] w-[76px] items-center justify-center rounded-2xl bg-white/90 p-2 shadow-[0_18px_40px_-10px_rgba(15,23,42,0.18)] ring-1 ring-slate-200/80 dark:bg-slate-800/95 dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.6)] dark:ring-slate-700/80">
            <Icon className="h-full w-full" />
          </div>
          <span
            className={`mt-3 font-display text-base font-bold tracking-tight whitespace-nowrap ${visual.labelClass}`}
            style={{
              opacity: phase === 'center' ? 1 : 0,
              transform: phase === 'center' ? 'translate3d(0, 0, 0)' : 'translate3d(0, 6px, 0)',
              transition:
                'opacity 150ms ease-out 50ms, transform 180ms cubic-bezier(0.22, 1, 0.36, 1) 40ms',
            }}
          >
            {launch.title}
          </span>
        </div>
      </div>
    </div>
  );
};

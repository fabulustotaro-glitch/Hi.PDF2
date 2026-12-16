import { Moon, Sun } from 'lucide-react';
import React from 'react';
import { useTheme } from '../contexts/ThemeContext';

interface ThemeToggleButtonProps {
  compactOnMobile?: boolean;
  className?: string;
}

export const ThemeToggleButton: React.FC<ThemeToggleButtonProps> = ({
  className = '',
}) => {
  const { isDark, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={isDark ? 'Passa al tema chiaro' : 'Passa al tema scuro'}
      aria-label={isDark ? 'Passa al tema chiaro' : 'Passa al tema scuro'}
      aria-pressed={isDark}
      className={`inline-flex min-h-[34px] min-w-[34px] cursor-pointer items-center justify-center rounded-lg border border-slate-200/90 bg-slate-50/90 p-1.5 text-slate-700 shadow-2xs transition-all duration-150 hover:border-slate-300 hover:bg-white hover:text-slate-900 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white shrink-0 ${className}`}
    >
      {isDark ? (
        <Sun className="h-4 w-4 shrink-0 text-amber-400" />
      ) : (
        <Moon className="h-4 w-4 shrink-0 text-slate-600" />
      )}
    </button>
  );
};

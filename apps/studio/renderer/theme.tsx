import React, {createContext, useContext, useState} from 'react';

export const THEMES = [
  {id: 'white', name: '纯白', description: '纯白底色与墨黑文字，干净、清晰。'},
  {id: 'paper', name: '纸白', description: '微暖的纸白与暖灰，温和、安静。'},
  {id: 'mist', name: '雾白', description: '微冷的雾白与石灰，轻盈、克制。'},
  {id: 'silver', name: '银白', description: '柔白底色与中性银灰，柔和、低对比。'},
] as const;
export type ThemeId = typeof THEMES[number]['id'];
const STORAGE_KEY = 'timedensity.appearance.theme';

function readTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (THEMES.some(theme => theme.id === saved)) return saved as ThemeId;
  } catch { /* Use the default if local preferences are unavailable. */ }
  return 'white';
}

// Apply before React mounts to avoid flashing the default palette on restart.
const initialTheme = readTheme();
document.documentElement.dataset.theme = initialTheme;

const ThemeContext = createContext<{theme: ThemeId; changeTheme: (theme: ThemeId) => void; error: string}>({
  theme: initialTheme, changeTheme: () => {}, error: '',
});

export function ThemeProvider({children}: {children: React.ReactNode}) {
  const [theme, setTheme] = useState(initialTheme);
  const [error, setError] = useState('');
  const changeTheme = (next: ThemeId) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.dataset.theme = next;
      setTheme(next);
      setError('');
    } catch { setError('无法保存配色，请重试。'); }
  };
  return <ThemeContext.Provider value={{theme, changeTheme, error}}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

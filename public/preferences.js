// Apply stored appearance before the application paints.
const themeKey = 'proba-theme';
const themeColor = document.querySelector('meta[name="theme-color"]');

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeColor.content = theme === 'dark' ? '#111318' : '#f8f7f2';
}

const chosenLanguage = new URLSearchParams(location.search).get('lang');
const explicitLanguage = chosenLanguage === 'en' || chosenLanguage === 'ru';
if (explicitLanguage) document.documentElement.lang = chosenLanguage;
try {
  applyTheme(localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light');
  if (explicitLanguage) localStorage.setItem('proba-language', chosenLanguage);
  else if (localStorage.getItem('proba-language') === 'en') document.documentElement.lang = 'en';
} catch {
  // The defaults still work when storage is disabled.
}

document.addEventListener('change', (event) => {
  const control = event.target;
  if (!control.matches('input[data-toggle-theme]')) return;
  const theme = control.checked ? 'dark' : 'light';
  applyTheme(theme);
  try { localStorage.setItem(themeKey, theme); } catch { /* The current page still uses the selected theme. */ }
});

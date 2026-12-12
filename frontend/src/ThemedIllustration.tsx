import { useEffect, useState } from 'react';

const currentTheme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

export default function ThemedIllustration({ sizes, desktopOnly = false }: { sizes: string; desktopOnly?: boolean }) {
  const [theme, setTheme] = useState(currentTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(currentTheme()));
    observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    setTheme(currentTheme());
    return () => observer.disconnect();
  }, []);

  const artwork = theme === 'dark' ? 'quiz-hero-dark' : 'quiz-hero';
  const src = (width: number) => '/assets/' + artwork + '-hd-' + width + '.webp';
  return <picture>
    <source media={desktopOnly ? '(min-width: 741px)' : undefined}
      srcSet={[720, 1080, 1448].map(n => src(n) + ' ' + n + 'w').join(', ')} sizes={sizes} />
    <img alt="" src={desktopOnly ? undefined : src(720)} width={1448} height={1086} fetchPriority="high" />
  </picture>;
}

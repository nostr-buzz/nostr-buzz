import { useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

export function ScrollToTop() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const list = params.get('list');
  const feed = pathname === '/social/explore' || pathname === '/social/reads' ? params.toString() : '';

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname, list, feed]);

  return null;
}

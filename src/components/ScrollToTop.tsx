import { useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

export function ScrollToTop() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const list = params.get('list');

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname, list]);

  return null;
}

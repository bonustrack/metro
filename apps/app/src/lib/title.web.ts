import { useContext, useEffect } from 'react';
import { Beside } from './beside.js';

const SITE = 'Metro';

export const pageTitle = (page: string | null): string => (page === null || page === '' ? SITE : `${page} - ${SITE}`);

export function noteTitle(page: string | null): string {
  document.title = pageTitle(page);
  return document.title;
}

export function useDocumentTitle(page: string | null): void {
  const beside = useContext(Beside);
  useEffect(() => {
    if (!beside) noteTitle(page);
  }, [beside, page]);
}

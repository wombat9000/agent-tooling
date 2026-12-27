export interface PaginationWindow {
  readonly page: number;
  readonly pageSize: number;
  readonly offset: number;
}

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 200;

/** Normalize raw page and pageSize query strings into bounded pagination parameters. */
export function normalizePaginationParams(rawPage?: string, rawPageSize?: string): PaginationWindow {
  const parsedPage = rawPage !== undefined ? Number.parseInt(rawPage, 10) : DEFAULT_PAGE;
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : DEFAULT_PAGE;

  const parsedSize = rawPageSize !== undefined ? Number.parseInt(rawPageSize, 10) : DEFAULT_PAGE_SIZE;
  const pageSize = Number.isFinite(parsedSize) && parsedSize >= 1
    ? Math.min(parsedSize, MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;

  return {
    page,
    pageSize,
    offset: (page - 1) * pageSize,
  };
}

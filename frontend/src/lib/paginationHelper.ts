interface PaginationCalc {
  safePage: number;
  safePageSize: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  startDisplay: number;
  endDisplay: number;
  pageNumbers: number[];
}

export function calculatePagination(
  page: number,
  pageSize: number,
  total: number,
  maxVisiblePages = 5,
): PaginationCalc {
  const numericSize = Number.isFinite(Number(pageSize)) ? Math.floor(Number(pageSize)) : 10;
  const safePageSize = Math.max(1, Math.min(50, numericSize));
  const safeTotal = Math.max(0, total);
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / safePageSize);
  const numericPage = Number.isFinite(Number(page)) ? Math.floor(Number(page)) : 1;
  const safePage = totalPages === 0 ? 1 : Math.max(1, Math.min(numericPage, totalPages));

  const startIndex = safeTotal === 0 ? 0 : (safePage - 1) * safePageSize;
  const endIndex = safeTotal === 0 ? 0 : Math.min(safeTotal, safePage * safePageSize);
  const startDisplay = safeTotal === 0 ? 0 : startIndex + 1;
  const endDisplay = endIndex;

  const pages: number[] = [];
  if (totalPages > 0) {
    let s = Math.max(1, safePage - Math.floor(maxVisiblePages / 2));
    let e = Math.min(totalPages, s + maxVisiblePages - 1);
    if (e - s < maxVisiblePages - 1) {
      s = Math.max(1, e - maxVisiblePages + 1);
    }
    for (let i = s; i <= e; i++) {
      pages.push(i);
    }
  }

  return {
    safePage,
    safePageSize,
    totalPages,
    startIndex,
    endIndex,
    startDisplay,
    endDisplay,
    pageNumbers: pages,
  };
}

export function slicePageRows<T>(rows: T[], page: number, pageSize: number): T[] {
  const { startIndex, endIndex } = calculatePagination(page, pageSize, rows.length);
  return rows.slice(startIndex, endIndex);
}

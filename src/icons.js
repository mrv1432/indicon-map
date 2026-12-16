const P = {
  up: 'M12 20V5m-6 6 6-6 6 6',
  left: 'M18 20v-6a4 4 0 0 0-4-4H5m5-5-5 5 5 5',
  right: 'M6 20v-6a4 4 0 0 1 4-4h9m-5-5 5 5-5 5',
  'bear-left': 'M16 20v-5a5 5 0 0 0-1.500-3.500L7 5m0 7V5h7',
  'bear-right': 'M8 20v-5a5 5 0 0 1 1.500-3.500L17 5m0 7V5h-7',
  flag: 'M6 21V4m0 1h11l-2.500 4 2.500 4H6',
  lift: 'M5 3h14v18H5zM9 10l3-3 3 3M9 14l3 3 3-3',
  stairs: 'M3 20h5v-4h4v-4h4V8h5',
  door: 'M6 21V4h12v17M3 21h18M14.500 12v1',
  back: 'm14 6-6 6 6 6',
  close: 'm6 6 12 12M18 6 6 18',
  locate: 'M12 2v3m0 14v3M2 12h3m14 0h3M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-4 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  search: 'M17 10.500a6.500 6.500 0 1 1-13 0 6.500 6.500 0 0 1 13 0ZM15.500 15.500 20 20',
  next: 'm10 6 6 6-6 6',
  walk: 'M13.500 5.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM9 21l2.500-6L9.500 12l1-4.500L7 9v3.500M10.500 7.500l2.500.500 2 3 3 1M11.500 15l3 2 1 4',
}
export const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`
export const north = '<svg viewBox="0 0 24 24" aria-hidden="true" class="needle"><path d="M12 3 16 12H8Z" fill="#d8432f"/><path d="M12 21 8 12h8Z" fill="#9fb2ad"/></svg>'

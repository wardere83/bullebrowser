// Only non-repayable grant/assistance instruments belong in these dashboards.
// Mixed procurement, loan or other financing records have no grant-only award
// amount in the source feed, so they cannot safely contribute to grant totals.
export function isGrantInstrument(value) {
  const kinds = String(value ?? '').split(/[,;]/).map(kind => kind.trim().toLowerCase()).filter(Boolean);
  return kinds.length > 0 && kinds.every(kind => kind === 'grant' || kind === 'cooperative agreement');
}

/** Keep keyboard focus on the same control when the table redraws. */
export function preserveTableFocus(table: HTMLElement): () => void {
  const active = table.ownerDocument.activeElement;
  if (!(active instanceof HTMLElement) || !table.contains(active)) return () => undefined;
  const testId = active.dataset.testid;
  const cardId = active.dataset.cardId;

  return () => {
    const controls = [...table.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex="0"]')];
    const replacement = controls.find((control) =>
      testId ? control.dataset.testid === testId : cardId && control.dataset.cardId === cardId);
    const nextCard = cardId ? controls.find((control) => control.dataset.legal === 'true') : undefined;
    (replacement ?? nextCard ?? table.querySelector<HTMLElement>('[data-testid="turn-hint"]'))
      ?.focus({ preventScroll: true });
  };
}

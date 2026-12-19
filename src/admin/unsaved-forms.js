export function createUnsavedFormsGuard(root, sectionName, messageElement = null) {
  const dirtyForms = new Set();

  function updateMessage() {
    if (messageElement) {
      messageElement.hidden = dirtyForms.size === 0;
    }
  }

  function markDirty(event) {
    if (!(event.target instanceof HTMLElement)) return;
    const form = event.target.closest("form");
    if (form && root.contains(form)) {
      dirtyForms.add(form);
      updateMessage();
    }
  }

  function clearDirty(event) {
    const target = event.target;
    const form = target instanceof HTMLFormElement
      ? target
      : target instanceof HTMLElement
        ? target.closest("form") || target.querySelector("form")
        : null;
    if (!form || !root.contains(form)) return;
    dirtyForms.delete(form);
    updateMessage();
  }

  root.addEventListener("input", markDirty);
  root.addEventListener("change", markDirty);
  root.addEventListener("reset", clearDirty);
  root.addEventListener("settings:saved", clearDirty);
  root.addEventListener("settings:discarded", clearDirty);

  function canLeave() {
    if (dirtyForms.size === 0) return true;
    if (!window.confirm(`You have unsaved ${sectionName} changes. Leave without saving them?`)) return false;
    [...dirtyForms].forEach((form) => form.reset());
    dirtyForms.clear();
    updateMessage();
    return true;
  }

  function warnBeforeUnload(event) {
    if (dirtyForms.size === 0) return;
    event.preventDefault();
    event.returnValue = "";
  }

  window.addEventListener("beforeunload", warnBeforeUnload);
  return { canLeave };
}

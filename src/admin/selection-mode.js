export function createSelectionModel() {
  const selectedIds = new Set();
  let active = false;

  function set(ids, selected) {
    if (!active) return;
    for (const id of ids) {
      if (typeof id !== "string" || !id) continue;
      if (selected) selectedIds.add(id);
      else selectedIds.delete(id);
    }
  }

  return {
    get active() {
      return active;
    },
    enter() {
      active = true;
    },
    cancel() {
      active = false;
      selectedIds.clear();
    },
    has(id) {
      return selectedIds.has(id);
    },
    set,
    getSelectedIds() {
      return [...selectedIds];
    },
    select(ids) {
      set(ids, true);
    },
    visibleState(visibleIds) {
      const selectedVisible = visibleIds.filter((id) => selectedIds.has(id)).length;
      return {
        checked: visibleIds.length > 0 && selectedVisible === visibleIds.length,
        indeterminate: selectedVisible > 0 && selectedVisible < visibleIds.length,
      };
    },
  };
}

export function initializeAdminSelectionMode({
  root,
  enterButton,
  toolbar,
  selectAll,
  selectedCount,
  deleteSelectedButton,
  cancelButton,
  getVisibleIds,
}) {
  const model = createSelectionModel();

  function refresh() {
    const visibleIds = [...new Set(getVisibleIds())];
    const selectedIds = model.getSelectedIds();
    enterButton.hidden = model.active;
    enterButton.disabled = visibleIds.length === 0;
    toolbar.hidden = !model.active;
    root.classList.toggle("admin-selection-mode", model.active);
    root.querySelectorAll("[data-admin-selection-cell]").forEach((cell) => {
      cell.hidden = !model.active;
    });
    root.querySelectorAll("[data-admin-selection-item]").forEach((checkbox) => {
      checkbox.checked = model.has(checkbox.dataset.adminSelectionItem);
    });
    const visibleState = model.visibleState(visibleIds);
    selectAll.checked = visibleState.checked;
    selectAll.indeterminate = visibleState.indeterminate;
    selectAll.disabled = visibleIds.length === 0;
    selectedCount.textContent = `${selectedIds.length} selected`;
    deleteSelectedButton.hidden = !model.active || selectedIds.length === 0;
  }

  root.addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-admin-selection-item]");
    if (!checkbox) return;
    model.set([checkbox.dataset.adminSelectionItem], checkbox.checked);
    refresh();
  });
  selectAll.addEventListener("change", () => {
    model.set([...new Set(getVisibleIds())], selectAll.checked);
    refresh();
  });
  enterButton.addEventListener("click", () => {
    model.enter();
    refresh();
  });
  cancelButton.addEventListener("click", () => {
    model.cancel();
    refresh();
  });

  refresh();
  return {
    cancel() {
      model.cancel();
      refresh();
    },
    enter() {
      model.enter();
      refresh();
    },
    get isActive() {
      return model.active;
    },
    refresh,
    select(ids) {
      model.select(ids);
      refresh();
    },
    getSelectedIds: () => model.getSelectedIds(),
  };
}

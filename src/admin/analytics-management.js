const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatRange(startAt, endAt) {
  const start = new Date(startAt);
  const end = new Date(new Date(endAt).getTime() - 1);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
    return "Date range unavailable";
  }
  return `${dateFormatter.format(start)} – ${dateFormatter.format(end)}`;
}

export function initializeAnalyticsManagement(root) {
  if (!root) {
    throw new Error("The JUDO Analytics page could not be initialized.");
  }

  const tabs = [...root.querySelectorAll("[data-analytics-tab]")];
  const panels = [...root.querySelectorAll("[data-analytics-panel]")];
  const compareToggle = root.querySelector("[data-analytics-compare]");
  const selectedRange = root.querySelector("[data-analytics-selected-range]");
  const comparisonRange = root.querySelector("[data-analytics-comparison-range]");

  function activateTab(tabId, focus = false) {
    tabs.forEach((tab) => {
      const selected = tab.dataset.analyticsTab === tabId;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus();
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.analyticsPanel !== tabId;
    });
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateTab(tab.dataset.analyticsTab));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = index;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      else return;
      event.preventDefault();
      activateTab(tabs[nextIndex].dataset.analyticsTab, true);
    });
  });

  function updateComparisonRange() {
    comparisonRange.hidden = !compareToggle.checked;
  }

  compareToggle.addEventListener("change", updateComparisonRange);
  updateComparisonRange();
  activateTab(tabs[0]?.dataset.analyticsTab);

  return {
    updateDateRange(filters) {
      selectedRange.textContent = formatRange(filters.startAt, filters.endAt);
      comparisonRange.querySelector("[data-analytics-comparison-dates]").textContent = formatRange(
        filters.previousStartAt,
        filters.previousEndAt,
      );
    },
  };
}

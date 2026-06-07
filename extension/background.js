/* background.js — Service worker for LeadScraper Console
 * Opens dashboard.html in a new tab on icon click.
 * If a dashboard tab already exists, focuses it instead of opening a duplicate.
 */

const DASHBOARD_PATH = "dashboard.html";

chrome.action.onClicked.addListener(async () => {
  const dashboardUrl = chrome.runtime.getURL(DASHBOARD_PATH);

  // Check if a dashboard tab is already open
  const tabs = await chrome.tabs.query({ url: dashboardUrl });

  if (tabs.length > 0 && tabs[0].id != null) {
    // Focus the existing tab
    await chrome.tabs.update(tabs[0].id, { active: true });
    if (tabs[0].windowId != null) {
      await chrome.windows.update(tabs[0].windowId, { focused: true });
    }
  } else {
    // Open a new dashboard tab
    await chrome.tabs.create({ url: dashboardUrl });
  }
});

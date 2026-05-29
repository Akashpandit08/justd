document.addEventListener("DOMContentLoaded", () => {
  const searchInput = document.getElementById("searchInput");
  const addSearchesBtn = document.getElementById("addSearchesBtn");
  const startBtn = document.getElementById("startBtn");
  const stopBtn = document.getElementById("stopBtn");
  const exportJsonBtn = document.getElementById("exportJsonBtn");
  const exportCsvBtn = document.getElementById("exportCsvBtn");
  const clearBtn = document.getElementById("clearBtn");

  function renderProgress(data) {
    document.getElementById("searchCount").innerText = data.searches || data.searchQueries?.length || 0;
    document.getElementById("urlsFound").innerText = data.urlsFound || data.allUrls?.length || 0;
    document.getElementById("scrapedCount").innerText = data.completed || data.stats?.completed || 0;
    document.getElementById("failedCount").innerText = data.failed || data.stats?.failed || 0;

    const total = data.total || data.stats?.total || 0;
    const completed = (data.completed || data.stats?.completed || 0) + (data.failed || data.stats?.failed || 0);
    const percent = total > 0 ? Math.min((completed / total) * 100, 100) : 0;
    document.getElementById("progressFill").style.width = `${percent}%`;

    const status = data.status || "idle";
    const badge = document.getElementById("statusBadge");
    badge.className = `status-badge ${status}`;
    badge.innerText = status.charAt(0).toUpperCase() + status.slice(1);

    startBtn.disabled = status === "running";
    stopBtn.disabled = status !== "running";
  }

  async function updateStatus() {
    const response = await chrome.runtime.sendMessage({ action: "getStatus" });
    if (response) renderProgress(response);
  }

  addSearchesBtn.addEventListener("click", async () => {
    const searches = searchInput.value.split("\n").map((search) => search.trim()).filter(Boolean);
    if (searches.length === 0) {
      alert("Please enter at least one search term");
      return;
    }

    await chrome.runtime.sendMessage({ action: "clear" });
    const response = await chrome.runtime.sendMessage({
      action: "addSearches",
      queries: searches
    });

    alert(`Added ${response.added} search queries. Click Start to begin auto-scraping.`);
    searchInput.value = "";
    updateStatus();
  });

  startBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "start" });
    startBtn.disabled = true;
    stopBtn.disabled = false;
  });

  stopBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "stop" });
    startBtn.disabled = false;
    stopBtn.disabled = true;
  });

  exportJsonBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "export" });
  });

  exportCsvBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "exportCSV" });
  });

  clearBtn.addEventListener("click", async () => {
    if (confirm("Clear all data?")) {
      await chrome.runtime.sendMessage({ action: "clear" });
      updateStatus();
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "progressUpdate") {
      renderProgress(message.data);
    }
  });

  updateStatus();
});

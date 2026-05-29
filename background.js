let scrapingState = {
  searchQueries: [],
  currentSearchIndex: 0,
  currentPageIndex: 0,
  allUrls: [],
  scrapedData: [],
  status: "idle",
  stats: { total: 0, completed: 0, failed: 0 }
};

async function saveState() {
  await chrome.storage.local.set({ scrapingState });
}

async function loadState() {
  const result = await chrome.storage.local.get(["scrapingState"]);
  if (result.scrapingState) {
    Object.assign(scrapingState, result.scrapingState);
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeSearchQuery(query) {
  return String(query || "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-in-[^-]+$/i, "");
}

function guessCity(query, fallback = "Gurgaon") {
  const match = String(query || "").match(/\bin\s+([a-z\s]+)$/i);
  if (!match) return fallback;

  return match[1]
    .trim()
    .replace(/\s+/g, "-")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

async function autoSearchAndGetUrls(searchQuery) {
  let tab;

  try {
    const city = guessCity(searchQuery);
    const query = normalizeSearchQuery(searchQuery);
    const searchUrl = `https://www.justdial.com/${encodeURIComponent(city)}/${encodeURIComponent(query)}/nct-11575244`;

    console.log(`Searching: ${searchUrl}`);
    tab = await chrome.tabs.create({ url: searchUrl, active: false });
    await delay(8000);

    const urls = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const businessUrls = [];
        const addUrl = (value) => {
          if (!value) return;

          try {
            const href = new URL(value, window.location.origin).href;
            if (href.includes("justdial.com") && href.includes("BZDET") && !businessUrls.includes(href)) {
              businessUrls.push(href);
            }
          } catch {
            // Ignore malformed URLs from dynamic attributes.
          }
        };

        [
          'a[href*="/"][href*="BZDET"]',
          ".resultbox a",
          ".store-name a",
          ".biz-name a",
          ".title a",
          ".listing a"
        ].forEach((selector) => {
          document.querySelectorAll(selector).forEach((link) => addUrl(link.href));
        });

        document.querySelectorAll("[data-url], [data-href]").forEach((element) => {
          addUrl(element.getAttribute("data-url") || element.getAttribute("data-href"));
        });

        return businessUrls;
      }
    });

    return urls[0]?.result || [];
  } catch (error) {
    console.error("Search error:", error);
    return [];
  } finally {
    if (tab?.id) {
      chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

async function scrapeBusinessPage(url) {
  let tab;

  try {
    console.log(`Scraping: ${url}`);
    tab = await chrome.tabs.create({ url, active: false });
    await delay(5000);

    const data = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const text = (selector) => document.querySelector(selector)?.innerText?.trim() || null;
        const attrOrText = (selector, attr) => {
          const element = document.querySelector(selector);
          return element?.getAttribute?.(attr) || element?.innerText?.trim() || null;
        };

        return {
          business_name: text('h1, .bizname, .fn, .shop-name, [itemprop="name"]'),
          address: text('[itemprop="address"], .address, .adrs, .cont-fl, .addrs-txt'),
          phone: text('[itemprop="telephone"], .phone, .tel, .mob, .contact-number, .ph-no'),
          rating: attrOrText('[itemprop="ratingValue"], .rating, .rate, .stars', "content"),
          reviews: attrOrText('[itemprop="reviewCount"], .review-count, .reviews', "content"),
          category: text(".cat, .category, .cate-name, .biz-cate"),
          timing: text(".timing, .open-hours, .hrs, .time"),
          website: (() => {
            const element = document.querySelector('[itemprop="url"], .website, .web, a[href^="http"]:not([href*="justdial"])');
            return element?.href || element?.innerText?.trim() || null;
          })(),
          description: (() => {
            const element = document.querySelector(".more-text, .des, .description, .about");
            return element?.innerText?.trim()?.substring(0, 500) || null;
          })(),
          page_url: window.location.href,
          scraped_at: new Date().toISOString()
        };
      }
    });

    return data[0]?.result || { error: "No data", url };
  } catch (error) {
    return { error: error.message, url };
  } finally {
    if (tab?.id) {
      chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

async function startAutoScraping() {
  if (scrapingState.status === "running") return;
  if (scrapingState.searchQueries.length === 0) {
    console.log("No search queries added");
    return;
  }

  scrapingState.status = "running";
  scrapingState.allUrls = [];
  scrapingState.scrapedData = [];
  scrapingState.currentSearchIndex = 0;
  scrapingState.currentPageIndex = 0;
  scrapingState.stats = { total: 0, completed: 0, failed: 0 };
  await saveState();
  updatePopup();

  for (let i = 0; i < scrapingState.searchQueries.length; i++) {
    if (scrapingState.status !== "running") break;

    scrapingState.currentSearchIndex = i;
    await saveState();
    updatePopup();

    const urls = await autoSearchAndGetUrls(scrapingState.searchQueries[i]);
    scrapingState.allUrls = [...new Set([...scrapingState.allUrls, ...urls])];
    scrapingState.stats.total = scrapingState.allUrls.length;
    await saveState();
    updatePopup();
    await delay(3000);
  }

  for (let i = 0; i < scrapingState.allUrls.length; i++) {
    if (scrapingState.status !== "running") break;

    scrapingState.currentPageIndex = i;
    await saveState();
    updatePopup();

    const data = await scrapeBusinessPage(scrapingState.allUrls[i]);

    if (!data.error) {
      scrapingState.scrapedData.push(data);
      scrapingState.stats.completed++;
    } else {
      scrapingState.stats.failed++;
    }

    await saveState();
    updatePopup();
    await delay(2000);
  }

  scrapingState.status = scrapingState.status === "running" ? "completed" : "idle";
  await saveState();
  updatePopup();
  console.log("Scraping finished");
}

function addSearchQueries(queries) {
  const cleanQueries = queries.map((query) => query.trim()).filter(Boolean);
  scrapingState.searchQueries = [...scrapingState.searchQueries, ...cleanQueries];
  saveState();
  updatePopup();
  return { added: cleanQueries.length };
}

function clearAll() {
  scrapingState.searchQueries = [];
  scrapingState.allUrls = [];
  scrapingState.scrapedData = [];
  scrapingState.currentSearchIndex = 0;
  scrapingState.currentPageIndex = 0;
  scrapingState.status = "idle";
  scrapingState.stats = { total: 0, completed: 0, failed: 0 };
  saveState();
  updatePopup();
}

function downloadText(contents, filename, mimeType) {
  const dataUrl = `data:${mimeType};charset=utf-8,${encodeURIComponent(contents)}`;
  chrome.downloads.download({ url: dataUrl, filename });
}

function exportData() {
  downloadText(
    JSON.stringify(scrapingState.scrapedData, null, 2),
    `justdial_businesses_${Date.now()}.json`,
    "application/json"
  );
}

function exportCSV() {
  if (scrapingState.scrapedData.length === 0) return;

  const headers = Object.keys(scrapingState.scrapedData[0]);
  const rows = [headers.join(",")];

  for (const item of scrapingState.scrapedData) {
    rows.push(
      headers
        .map((header) => `"${String(item[header] || "").replace(/"/g, '""')}"`)
        .join(",")
    );
  }

  downloadText(rows.join("\n"), `justdial_businesses_${Date.now()}.csv`, "text/csv");
}

function updatePopup() {
  chrome.runtime
    .sendMessage({
      type: "progressUpdate",
      data: {
        status: scrapingState.status,
        searches: scrapingState.searchQueries.length,
        currentSearch: scrapingState.currentSearchIndex + 1,
        urlsFound: scrapingState.allUrls.length,
        currentUrl: scrapingState.currentPageIndex + 1,
        completed: scrapingState.stats.completed,
        failed: scrapingState.stats.failed,
        total: scrapingState.stats.total
      }
    })
    .catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.action) {
    case "addSearches":
      sendResponse(addSearchQueries(message.queries || []));
      break;
    case "start":
      startAutoScraping();
      sendResponse({ success: true });
      break;
    case "stop":
      scrapingState.status = "idle";
      saveState().then(updatePopup);
      sendResponse({ success: true });
      break;
    case "clear":
      clearAll();
      sendResponse({ success: true });
      break;
    case "export":
      exportData();
      sendResponse({ success: true });
      break;
    case "exportCSV":
      exportCSV();
      sendResponse({ success: true });
      break;
    case "getStatus":
      sendResponse(scrapingState);
      break;
    default:
      sendResponse({ success: false, error: "Unknown action" });
  }

  return true;
});

loadState();
